//! 关系网数据：nodes(persons，确保含 self) + edges(relationship_edges 当前全量值)。

use crate::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;
use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::Ordering;
use yuantuan_core::db::SqliteExt;

/// Loaded on selection: keep the graph's initial response small.
pub async fn person_detail(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<RelationsQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let mut conn = state.open_db().await.map_err(|e| err(&e.to_string()))?;
    q.validate()?;
    let directory_sql=q.sql("SELECT (SELECT directory_id FROM memory_directory WHERE person_id=?1)")?;
    let directory_id: Option<String> = conn
        .query_row(
            &directory_sql,
            yuantuan_core::db::params![id],
            |r| r.try_get(0),
        )
        .await
        .map_err(|e| err(&e.to_string()))?;
    let Some(directory_id) = directory_id else {
        return Err((StatusCode::NOT_FOUND, Json(json!({"error":"人物不存在"}))));
    };
    let profile = match q.platform.as_deref() {
        Some(space)=>yuantuan_core::memory::space_profiles(&mut conn,space,std::slice::from_ref(&directory_id),i64::MAX).await,
        None=>yuantuan_core::memory::directory_profiles(&mut conn,std::slice::from_ref(&directory_id),i64::MAX).await,
    }
        .map_err(|e| err(&e.to_string()))?
        .remove(&directory_id).unwrap_or_default();
    let visuals_sql=q.sql("SELECT m.msg_id,m.chat_id,m.ts,i.status,i.observation,i.image_index FROM message_images i JOIN messages m ON m.msg_id=i.msg_id WHERE m.sender_pid=?1 ORDER BY m.msg_id DESC,i.image_index LIMIT 6")?;
    let visuals = conn.prepare(&visuals_sql).await.map_err(|e|err(&e.to_string()))?
        .query_map(yuantuan_core::db::params![id],|r|{
            let raw: Option<String> = r.try_get(4)?;
            let observation = raw.and_then(|s|serde_json::from_str::<yuantuan_core::vision::Observation>(&s).ok());
            Ok(json!({"source_msg_id":r.try_get::<i64,_>(0)?,"chat_id":r.try_get::<String,_>(1)?,"ts":r.try_get::<i64,_>(2)?,"status":r.try_get::<String,_>(3)?,"observation":observation,"image_index":r.try_get::<i64,_>(5)?,"identity_confirmed":false}))
        }).await.map_err(|e|err(&e.to_string()))?.collect::<sqlx::Result<Vec<_>>>().map_err(|e|err(&e.to_string()))?;
    let events_sql=q.sql("SELECT from_pid,to_pid,kind,evidence,created_at FROM relationship_events WHERE from_pid=?1 OR to_pid=?1 ORDER BY id DESC LIMIT 10")?;
    let events = conn.prepare(&events_sql).await.map_err(|e|err(&e.to_string()))?
        .query_map(yuantuan_core::db::params![id],|r|Ok(json!({"from":r.try_get::<String,_>(0)?,"to":r.try_get::<String,_>(1)?,"kind":r.try_get::<String,_>(2)?,"evidence":r.try_get::<Option<String>,_>(3)?,"ts":r.try_get::<i64,_>(4)?}))).await.map_err(|e|err(&e.to_string()))?
        .collect::<sqlx::Result<Vec<_>>>().map_err(|e|err(&e.to_string()))?;
    let portrait_sql=q.sql("WITH latest AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY item_key ORDER BY source_end_id DESC,id DESC) AS rn FROM memory_items WHERE owner_type='person'
        AND owner_id IN (SELECT ?1 UNION ALL SELECT alias FROM memory_aliases WHERE person_id=?1))
        SELECT * FROM latest WHERE rn=1 AND status!='corrected' ORDER BY CASE WHEN item_key='summary' THEN 0 ELSE 1 END,source_end_id DESC LIMIT 24")?;
    let portrait=sqlx::query(&portrait_sql)
        .bind(&id).fetch_all(&mut *conn).await.map_err(|e|err(&e.to_string()))?;
    let portrait:Vec<Value>=portrait.iter().filter_map(|r|{let content:String=r.try_get("content").ok()?;if yuantuan_core::consolidation::is_sensitive(&content){return None}Some(json!({"id":r.try_get::<i64,_>("id").ok()?,"key":r.try_get::<String,_>("item_key").ok()?,"content":content,"kind":r.try_get::<String,_>("kind").ok()?,"status":r.try_get::<String,_>("status").ok()?,"source_chat_type":r.try_get::<String,_>("source_chat_type").ok()?,"source_chat_id":r.try_get::<String,_>("source_chat_id").ok()?,"evidence":serde_json::from_str::<Value>(&r.try_get::<String,_>("evidence").ok()?).ok()?}))}).collect();
    Ok(Json(
        json!({"portrait":portrait,"person_id":id,"profile":profile,"visual_observations":visuals,"relationship_evidence":events}),
    ))
}

#[derive(Default, Deserialize)]
pub struct RelationsQuery {
    platform: Option<String>,
}
impl RelationsQuery {
    fn validate(&self)->Result<(),(StatusCode,Json<Value>)> {
        if self.platform.as_deref().is_some_and(|v|!yuantuan_core::memory::spaces::valid_id(v)) {return Err((StatusCode::BAD_REQUEST,Json(json!({"error":"空间参数无效"}))))} Ok(())
    }
    fn sql(&self,sql:&str)->Result<String,(StatusCode,Json<Value>)> {
        self.validate()?;
        match self.platform.as_deref(){Some(space)=>yuantuan_core::memory::spaces::scoped_sql(space,sql).map_err(|e|err(&e.to_string())),None=>Ok(sql.into())}
    }
}

pub async fn relations(
    State(state): State<AppState>,
    Query(q): Query<RelationsQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    q.validate()?;
    let mut conn = state
        .open_db()
        .await
        .map_err(|e| err(&format!("数据库打开失败: {e}")))?;

    let mut nodes: Vec<Value> = Vec::new();
    {
        let nodes_sql=q.sql(
                "SELECT p.person_id, COALESCE(p.display_name, ''), p.first_seen, p.last_seen,
                    (SELECT i.platform FROM identities i WHERE i.person_id=p.person_id ORDER BY i.id DESC LIMIT 1),
                    (SELECT i.platform_uid FROM identities i WHERE i.person_id=p.person_id ORDER BY i.id DESC LIMIT 1),
                    (SELECT avatar_url FROM person_avatars WHERE person_id=p.person_id)
                 FROM persons p")?;
        let nodes_sql = if let Some(space) = q.platform.as_deref() {
            format!("{nodes_sql} WHERE p.person_id='self' OR EXISTS(SELECT 1 FROM main.memory_space_origins o WHERE o.person_id=p.person_id AND o.space_id='{space}')")
        } else { nodes_sql };
        let mut stmt = conn
            .prepare(
                &nodes_sql,
            )
            .await
            .map_err(|e| err(&format!("查询失败: {e}")))?;
        let resolver = state.extras.avatar_resolver.as_ref();
        let rows = stmt
            .query_map(yuantuan_core::db::params![], |r| {
                let id: String = r.try_get(0)?;
                let platform: Option<String> = r.try_get(4)?;
                let platform_uid = r
                    .try_get::<Option<String>, _>(5)?
                    .filter(|uid| !uid.is_empty());
                let qq = match (platform.as_deref(), platform_uid.as_deref()) {
                    (Some("qq"), Some(uid)) if uid.bytes().all(|b| b.is_ascii_digit()) => {
                        Some(uid.to_owned())
                    }
                    _ => None,
                };
                let stored_avatar: Option<String> = r.try_get(6)?;
                let avatar_url = stored_avatar.or_else(|| match (resolver, platform.as_deref(), platform_uid.as_deref()) {
                    (Some(f), Some(p), Some(uid)) => f(p, uid),
                    _ => None,
                });
                Ok(json!({
                    "id": id,
                    "name": r.try_get::<String, _>(1)?,
                    "first_seen": r.try_get::<i64, _>(2)?,
                    "last_seen": r.try_get::<i64, _>(3)?,
                    "platform": platform,
                    "platform_uid": platform_uid,
                    "qq": qq,
                    "avatar_url": avatar_url,
                }))
            })
            .await
            .map_err(|e| err(&format!("查询失败: {e}")))?;
        nodes.extend(rows.filter_map(|r| r.ok()));
    }
    let own_sql=q.sql("SELECT platform_uid FROM identities WHERE person_id = 'self' ORDER BY id DESC")?;
    let own_qqs = sqlx::query_scalar::<_, String>(&own_sql)
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| err(&format!("查询自身身份失败: {e}")))?;

    let mut edges: Vec<Value> = Vec::new();
    {
        let edges_sql=q.sql("SELECT from_pid, to_pid, trust, familiar, updated_at FROM relationship_edges")?;
        let mut stmt = conn
            .prepare(&edges_sql)
            .await
            .map_err(|e| err(&format!("查询失败: {e}")))?;
        let rows = stmt
            .query_map(yuantuan_core::db::params![], |r| {
                Ok(json!({
                    "from": r.try_get::<String, _>(0)?,
                    "to": r.try_get::<String, _>(1)?,
                    "trust": r.try_get::<f64, _>(2)?,
                    "familiar": r.try_get::<f64, _>(3)?,
                    "updated_at": r.try_get::<i64, _>(4)?,
                }))
            })
            .await
            .map_err(|e| err(&format!("查询失败: {e}")))?;
        edges.extend(rows.filter_map(|r| r.ok()));
    }
    if q.platform.is_some() {
        let mut visible: HashSet<String> = nodes
            .iter()
            .filter_map(|n| n["id"].as_str().map(str::to_owned))
            .collect();
        // canonical_graph adds the bot node even before a channel has stored it.
        visible.insert("self".into());
        edges.retain(|e| {
            e["from"].as_str().is_some_and(|id| visible.contains(id))
                && e["to"].as_str().is_some_and(|id| visible.contains(id))
        });
    }

    if let Some(space)=q.platform.as_deref() {
        let rows=sqlx::query("SELECT person_id,directory_id FROM memory_space_people WHERE space_id=?").bind(space).fetch_all(&mut *conn).await.map_err(|e|err(&e.to_string()))?;
        let directory:BTreeMap<String,String>=rows.iter().map(|r|Ok((r.try_get("person_id")?,r.try_get("directory_id")?))).collect::<sqlx::Result<_>>().map_err(|e|err(&e.to_string()))?;
        for node in &mut nodes {if let Some(id)=node["id"].as_str().and_then(|id|directory.get(id)){node["id"]=json!(id)}}
        for edge in &mut edges {for field in ["from","to"] {if let Some(id)=edge[field].as_str().and_then(|id|directory.get(id)){edge[field]=json!(id)}}}
        let mut unique:BTreeMap<String,Value>=BTreeMap::new();
        for node in nodes {let id=node["id"].as_str().unwrap_or("").to_owned();if unique.get(&id).is_none_or(|old|node["last_seen"].as_i64()>old["last_seen"].as_i64()){unique.insert(id,node);}}
        nodes=unique.into_values().collect();
    }
    Ok(Json(canonical_graph(
        nodes,
        edges,
        state.extras.self_qq.load(Ordering::Relaxed),
        own_qqs,
    )))
}

/// Project legacy bot aliases onto self. Stored messages and relationship rows
/// remain intact; equal display names never establish identity.
fn canonical_graph(
    mut nodes: Vec<Value>,
    edges: Vec<Value>,
    live_qq: u64,
    mut own_qqs: Vec<String>,
) -> Value {
    if live_qq != 0 {
        own_qqs.insert(0, live_qq.to_string());
    }
    own_qqs.retain(|q| !q.is_empty() && q.bytes().all(|b| b.is_ascii_digit()));
    let mut aliases: HashSet<String> = own_qqs.iter().map(|q| format!("p_{q}")).collect();
    aliases.insert("self".into());
    for node in &nodes {
        if node["qq"]
            .as_str()
            .is_some_and(|q| own_qqs.iter().any(|own| own == q))
        {
            if let Some(id) = node["id"].as_str() {
                aliases.insert(id.to_owned());
            }
        }
    }
    let mut me = nodes
        .iter()
        .find(|n| n["id"] == "self")
        .cloned()
        .unwrap_or_else(|| json!({"id":"self", "name":"云团"}));
    nodes.retain(|node| {
        if !node["id"].as_str().is_some_and(|id| aliases.contains(id)) {
            return true;
        }
        for (field, earliest) in [("first_seen", true), ("last_seen", false)] {
            if let Some(value) = node[field].as_i64() {
                let merged = me[field].as_i64().map_or(value, |old| {
                    if earliest {
                        old.min(value)
                    } else {
                        old.max(value)
                    }
                });
                me[field] = json!(merged);
            }
        }
        false
    });
    if let Some(qq) = own_qqs.first() {
        me["qq"] = json!(qq);
        me["avatar_url"] = json!(format!("https://q1.qlogo.cn/g?b=qq&nk={qq}&s=100"));
    }
    nodes.insert(0, me);

    let mut merged: BTreeMap<(String, String), (bool, Value)> = BTreeMap::new();
    for mut edge in edges {
        let canonical = edge["from"] == "self" || edge["to"] == "self";
        for field in ["from", "to"] {
            if edge[field].as_str().is_some_and(|id| aliases.contains(id)) {
                edge[field] = json!("self");
            }
        }
        if edge["from"] == "self" && edge["to"] == "self" {
            continue;
        }
        let pair = (
            edge["from"].as_str().unwrap_or("").to_owned(),
            edge["to"].as_str().unwrap_or("").to_owned(),
        );
        let replace = merged.get(&pair).is_none_or(|(old_canonical, old)| {
            (edge["updated_at"].as_i64().unwrap_or(0), canonical)
                > (old["updated_at"].as_i64().unwrap_or(0), *old_canonical)
        });
        if replace {
            merged.insert(pair, (canonical, edge));
        }
    }
    let edges: Vec<_> = merged.into_values().map(|(_, edge)| edge).collect();
    json!({"nodes":nodes, "edges":edges})
}

fn err(msg: &str) -> (StatusCode, Json<Value>) {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": msg })),
    )
}
