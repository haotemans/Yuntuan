//! Channel-neutral memory/relationship storage boundary. Adapters register their
//! routes; reads are isolated snapshots, not a platform filter over a shared view.
use crate::db::SqliteExt;
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};

// Every migrated column is retained, including provenance and historical states.
const TABLES: &[(&str, &[&str])] = &[
    (
        "persons",
        &[
            "person_id",
            "display_name",
            "first_seen",
            "last_seen",
            "note",
        ],
    ),
    (
        "identities",
        &["id", "person_id", "platform", "platform_uid"],
    ),
    (
        "member_profiles",
        &["chat_id", "person_id", "card", "updated_at"],
    ),
    (
        "long_memories",
        &[
            "id",
            "owner_type",
            "owner_id",
            "content",
            "source",
            "created_at",
            "updated_at",
            "source_chat_id",
            "source_msg_id",
            "source_end_msg_id",
        ],
    ),
    (
        "summaries",
        &[
            "id",
            "owner_type",
            "owner_id",
            "period",
            "date",
            "summary",
            "msg_id_start",
            "msg_id_end",
            "created_at",
        ],
    ),
    (
        "person_profile_facts",
        &[
            "person_id",
            "field",
            "content",
            "source_msg_id",
            "evidence_quote",
            "updated_at",
        ],
    ),
    (
        "person_profile_versions",
        &[
            "id",
            "person_id",
            "field",
            "content",
            "source_msg_id",
            "evidence_quote",
            "source_chat_id",
            "source_chat_type",
            "source_ts",
            "recorded_at",
        ],
    ),
    (
        "memory_items",
        &[
            "id",
            "owner_type",
            "owner_id",
            "item_key",
            "kind",
            "content",
            "status",
            "source_chat_id",
            "source_chat_type",
            "source_end_id",
            "evidence",
            "valid_until",
            "recorded_at",
        ],
    ),
    (
        "memory_facts",
        &[
            "id",
            "batch_id",
            "owner_type",
            "owner_id",
            "content",
            "source_chat_id",
            "source_chat_type",
            "source_msg_id",
            "evidence_quote",
            "source_ts",
            "created_at",
        ],
    ),
    (
        "memory_diary_entries",
        &[
            "id",
            "batch_id",
            "owner_type",
            "owner_id",
            "source_chat_id",
            "source_chat_type",
            "date",
            "content",
            "source_msg_id",
            "source_end_msg_id",
            "message_count",
            "created_at",
        ],
    ),
    (
        "relationship_edges",
        &["from_pid", "to_pid", "trust", "familiar", "updated_at"],
    ),
    (
        "relationship_events",
        &[
            "id",
            "from_pid",
            "to_pid",
            "kind",
            "delta_familiar",
            "delta_trust",
            "evidence",
            "created_at",
        ],
    ),
];

fn literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}
pub fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// A SQL compatibility projection within ONE space. Canonical snapshots are in
/// memory_space_records; old model routines can migrate without rewriting evidence.
pub fn scoped_sql(space: &str, sql: &str) -> Result<String> {
    ensure!(valid_id(space), "记忆空间标识无效");
    let space = literal(space);
    let mut ctes = Vec::new();
    ctes.push(format!("messages AS (SELECT m.* FROM main.messages m WHERE m.msg_id<=(SELECT baseline_msg_id FROM main.memory_spaces WHERE id={space}) OR EXISTS(SELECT 1 FROM main.memory_space_routes route WHERE route.space_id={space} AND route.chat_id=m.chat_id AND route.chat_type=m.chat_type))"));
    for (table, columns) in TABLES {
        let fields = columns
            .iter()
            .map(|c| format!("json_extract(payload,'$.{c}') AS {c}"))
            .collect::<Vec<_>>()
            .join(",");
        // Keep imported snapshots for audit/rollback, but never use unmatched
        // cross-channel relationships in either the graph or model context.
        let native = if matches!(*table, "relationship_edges" | "relationship_events") {
            format!(" AND origin_space={space} AND (json_extract(payload,'$.from_pid')='self' OR EXISTS(SELECT 1 FROM main.memory_space_origins o WHERE o.person_id=json_extract(payload,'$.from_pid') AND o.space_id={space})) AND (json_extract(payload,'$.to_pid')='self' OR EXISTS(SELECT 1 FROM main.memory_space_origins o WHERE o.person_id=json_extract(payload,'$.to_pid') AND o.space_id={space}))")
        } else { String::new() };
        ctes.push(format!("{table} AS (SELECT {fields} FROM main.memory_space_records WHERE space_id={space} AND collection='{table}'{native})"));
    }
    ctes.push(format!("memory_directory AS (SELECT person_id,directory_id FROM main.memory_space_people WHERE space_id={space})"));
    ctes.push(format!("memory_aliases AS (SELECT a.person_id,b.person_id AS alias FROM main.memory_space_people a JOIN main.memory_space_people b ON a.space_id=b.space_id AND a.directory_id=b.directory_id AND a.person_id<>b.person_id WHERE a.space_id={space})"));
    let sql = sql.trim_start();
    let body = if sql
        .get(..5)
        .is_some_and(|p| p.eq_ignore_ascii_case("WITH "))
    {
        &sql[5..]
    } else {
        sql
    };
    Ok(if body.len() != sql.len() {
        format!("WITH {},{body}", ctes.join(","))
    } else {
        format!("WITH {} {sql}", ctes.join(","))
    })
}

pub async fn for_chat(c: &mut SqliteConnection, chat: &str, kind: &str) -> Result<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT space_id FROM memory_space_routes WHERE chat_id=? AND chat_type=?",
    )
    .bind(chat)
    .bind(kind)
    .fetch_optional(c)
    .await?)
}
pub async fn chat_sql(
    c: &mut SqliteConnection,
    chat: &str,
    kind: &str,
    sql: &str,
) -> Result<String> {
    match for_chat(c, chat, kind).await? {
        Some(space) => scoped_sql(&space, sql),
        None => Ok(sql.into()),
    }
}

pub async fn register_space(c: &mut SqliteConnection, id: &str, title: &str) -> Result<()> {
    ensure!(
        valid_id(id) && title.chars().count() <= 100,
        "记忆空间配置无效"
    );
    sqlx::query("INSERT INTO memory_spaces(id,title,created_at) VALUES(?,?,unixepoch()) ON CONFLICT(id) DO NOTHING")
        .bind(id).bind(title).execute(c).await?;
    Ok(())
}

/// Call inside the adapter's message transaction, before it creates the person.
pub async fn register_source(
    c: &mut SqliteConnection,
    space: &str,
    chat: &str,
    kind: &str,
    person: &str,
) -> Result<()> {
    ensure!(
        valid_id(space)
            && matches!(kind, "group" | "private")
            && !chat.is_empty()
            && !person.is_empty(),
        "记忆来源无效"
    );
    register_space(c, space, space).await?;
    let prior = for_chat(c, chat, kind).await?;
    ensure!(
        prior.as_deref().is_none_or(|v| v == space),
        "会话已属于另一记忆空间"
    );
    sqlx::query(
        "INSERT OR IGNORE INTO memory_space_routes(chat_id,chat_type,space_id) VALUES(?,?,?)",
    )
    .bind(chat)
    .bind(kind)
    .bind(space)
    .execute(&mut *c)
    .await?;
    if person != "self" {
        let old: Option<String> =
            sqlx::query_scalar("SELECT space_id FROM memory_space_origins WHERE person_id=?")
                .bind(person)
                .fetch_optional(&mut *c)
                .await?;
        ensure!(
            old.as_deref().is_none_or(|v| v == space),
            "人物标识已属于另一渠道，适配器须提供独立标识"
        );
        sqlx::query("INSERT OR IGNORE INTO memory_space_origins(person_id,space_id) VALUES(?,?)")
            .bind(person)
            .bind(space)
            .execute(&mut *c)
            .await?;
        sqlx::query("INSERT OR IGNORE INTO memory_space_people(space_id,person_id,directory_id,origin_space) VALUES(?,?,?,?)").bind(space).bind(person).bind(person).bind(space).execute(&mut *c).await?;
    }
    Ok(())
}

fn origin(table: &str, prefix: &str) -> String {
    let p = |column: &str| format!("{prefix}.{column}");
    let person = if table == "relationship_edges" || table == "relationship_events" {
        format!(
            "CASE WHEN {}='self' THEN {} ELSE {} END",
            p("from_pid"),
            p("to_pid"),
            p("from_pid")
        )
    } else if [
        "persons",
        "identities",
        "member_profiles",
        "person_profile_versions",
        "person_profile_facts",
    ]
    .contains(&table)
    {
        p("person_id")
    } else {
        p("owner_id")
    };
    let owner =
        format!("(SELECT space_id FROM main.memory_space_origins WHERE person_id={person})");
    let chat = if table == "member_profiles" {
        Some(p("chat_id"))
    } else if [
        "long_memories",
        "person_profile_versions",
        "memory_items",
        "memory_facts",
        "memory_diary_entries",
    ]
    .contains(&table)
    {
        Some(p("source_chat_id"))
    } else {
        None
    };
    match chat {Some(chat)=>format!("COALESCE((SELECT space_id FROM main.memory_space_routes WHERE chat_id={chat} LIMIT 1),{owner})"),None=>owner}
}

fn record_key(table: &str, prefix: &str) -> String {
    let columns: &[&str] = match table {
        "persons" => &["person_id"],
        "member_profiles" => &["chat_id", "person_id"],
        "person_profile_facts" => &["person_id", "field"],
        "relationship_edges" => &["from_pid", "to_pid"],
        _ => &["id"],
    };
    format!(
        "json_array({})",
        columns
            .iter()
            .map(|column| format!("{prefix}.{column}"))
            .collect::<Vec<_>>()
            .join(",")
    )
}

/// V25 only. Copies complete rows into each initial space; later writes update
/// just the originating space. No live cross-channel view or implicit ID binding.
pub(crate) async fn migrate_legacy(c: &mut SqliteConnection) -> Result<()> {
    let completed: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM memory_space_migrations WHERE space_id IN ('onebot','qq_official')",
    )
    .fetch_one(&mut *c)
    .await?;
    // Schema replay/rollback must never refresh an already isolated baseline.
    if completed == (TABLES.len() * 2) as i64 {
        return Ok(());
    }
    register_space(c, "onebot", "OneBot QQ").await?;
    register_space(c, "qq_official", "QQ 官方 Bot").await?;
    c.execute_batch("UPDATE memory_spaces SET baseline_msg_id=(SELECT COALESCE(MAX(msg_id),0) FROM messages) WHERE id IN ('onebot','qq_official')").await?;
    c.execute_batch("INSERT INTO memory_space_routes(chat_id,chat_type,space_id) SELECT DISTINCT chat_id,chat_type,CASE WHEN substr(chat_id,1,12)='qq-official_' THEN 'qq_official' ELSE 'onebot' END FROM messages WHERE chat_type IN ('group','private');
        INSERT INTO memory_space_origins(person_id,space_id) SELECT person_id,CASE WHEN substr(person_id,1,12)='qq-official_' THEN 'qq_official' ELSE 'onebot' END FROM persons WHERE person_id<>'self';
        INSERT INTO memory_space_people(space_id,person_id,directory_id,origin_space) SELECT s.id,p.person_id,p.person_id,COALESCE(o.space_id,s.id) FROM memory_spaces s CROSS JOIN persons p LEFT JOIN memory_space_origins o USING(person_id);")
        .await?;
    for (table, columns) in TABLES {
        let payload = |prefix: &str| {
            format!(
                "json_object({})",
                columns
                    .iter()
                    // json_object's default REAL rendering can round an f64 to
                    // 15 significant digits. Emit SQLite's extended precision
                    // representation as a JSON number for a lossless round trip.
                    .map(|column| format!("'{column}',CASE WHEN typeof({prefix}.{column})='real' THEN json(printf('%!.26g',{prefix}.{column})) ELSE {prefix}.{column} END"))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        };
        let source = origin(table, "r");
        c.execute_batch(&format!("INSERT INTO memory_space_records(space_id,collection,record_key,record_id,payload,origin_space,imported,updated_at)
            SELECT s.id,'{table}',{},r.rowid,{},COALESCE({source},'legacy'),1,unixepoch() FROM main.{table} r CROSS JOIN memory_spaces s;
            INSERT INTO memory_space_migrations(space_id,collection,source_count,copied_count,migrated_at)
            SELECT s.id,'{table}',(SELECT COUNT(*) FROM main.{table}),(SELECT COUNT(*) FROM memory_space_records WHERE space_id=s.id AND collection='{table}'),unixepoch() FROM memory_spaces s;",record_key(table,"r"),payload("r")))
            .await?;
        for action in ["INSERT", "UPDATE"] {
            let source = origin(table, "NEW");
            c.execute_batch(&format!("CREATE TRIGGER memory_space_{table}_{} AFTER {action} ON {table} WHEN {source} IS NOT NULL BEGIN
                INSERT INTO memory_space_records(space_id,collection,record_key,record_id,payload,origin_space,imported,updated_at)
                VALUES({source},'{table}',{},NEW.rowid,{},{source},0,unixepoch())
                ON CONFLICT(space_id,collection,record_key) DO UPDATE SET payload=excluded.payload,record_id=excluded.record_id,imported=0,updated_at=excluded.updated_at;
                UPDATE memory_material_epoch SET epoch=epoch+1 WHERE id=1;
                END;",action.to_lowercase(),record_key(table,"NEW"),payload("NEW"))).await?;
        }
        let source = origin(table, "OLD");
        c.execute_batch(&format!("CREATE TRIGGER memory_space_{table}_delete AFTER DELETE ON {table} WHEN {source} IS NOT NULL BEGIN
            DELETE FROM memory_space_records WHERE space_id={source} AND collection='{table}' AND record_key={};
            UPDATE memory_material_epoch SET epoch=epoch+1 WHERE id=1; END;",record_key(table,"OLD"))).await?;
    }
    // Future work queues are channel-local even when an administrator has matched
    // identities for the initial import. The legacy views stay for rollback.
    c.execute_batch("CREATE VIEW memory_processing_directory AS SELECT d.person_id,CASE WHEN o.person_id IS NOT NULL THEN d.person_id ELSE d.directory_id END AS directory_id FROM memory_directory d LEFT JOIN memory_space_origins o USING(person_id);
        CREATE VIEW memory_processing_aliases AS SELECT a.* FROM memory_aliases a WHERE NOT EXISTS(SELECT 1 FROM memory_space_origins o WHERE o.person_id=a.person_id);")
        .await?;
    let pairs = sqlx::query("SELECT source_pid,target_pid FROM memory_identity_links")
        .fetch_all(&mut *c)
        .await?;
    for pair in pairs {
        bind_observed(
            c,
            &pair.try_get::<String, _>("source_pid")?,
            &pair.try_get::<String, _>("target_pid")?,
        )
        .await?;
    }
    Ok(())
}

/// Only explicit confirmed pairs AND two observed persons can be bound. Nothing
/// here grants permissions, creates OpenIDs or copies subsequent channel writes.
pub async fn bind_observed(c: &mut SqliteConnection, a: &str, b: &str) -> Result<bool> {
    let exists:bool=sqlx::query_scalar("SELECT ?1<>?2 AND ?1<>'self' AND ?2<>'self' AND EXISTS(SELECT 1 FROM persons WHERE person_id=?1) AND EXISTS(SELECT 1 FROM persons WHERE person_id=?2)").bind(a).bind(b).fetch_one(&mut *c).await?;
    if !exists {
        return Ok(false);
    }
    sqlx::query("UPDATE memory_space_people SET directory_id=?2 WHERE person_id=?1 AND EXISTS(SELECT 1 FROM memory_space_people peer WHERE peer.space_id=memory_space_people.space_id AND peer.person_id=?2)").bind(a).bind(b).execute(&mut *c).await?;
    sqlx::query("UPDATE memory_material_epoch SET epoch=epoch+1 WHERE id=1")
        .execute(c)
        .await?;
    Ok(true)
}

pub async fn catalog(c: &mut SqliteConnection) -> Result<Vec<Value>> {
    let rows=sqlx::query("SELECT s.id,s.title,(SELECT COUNT(DISTINCT directory_id) FROM memory_space_people p WHERE p.space_id=s.id) AS people,(SELECT COUNT(*) FROM memory_space_records r WHERE r.space_id=s.id AND r.collection='long_memories') AS memories,(SELECT COUNT(*) FROM memory_space_records r WHERE r.space_id=s.id AND r.collection IN ('summaries','memory_diary_entries')) AS summaries,(SELECT COUNT(*) FROM memory_space_migrations m WHERE m.space_id=s.id AND source_count<>copied_count) AS migration_errors FROM memory_spaces s ORDER BY s.created_at,s.id").fetch_all(&mut *c).await?;
    let mut items = Vec::new();
    for row in rows {
        let space: String = row.try_get("id")?;
        let edges: i64 = sqlx::query_scalar(&scoped_sql(&space, "SELECT COUNT(*) FROM relationship_edges")?)
            .fetch_one(&mut *c).await?;
        let nodes: i64 = sqlx::query_scalar("SELECT COUNT(DISTINCT directory_id)+1 FROM memory_space_people p JOIN memory_space_origins o ON o.person_id=p.person_id AND o.space_id=p.space_id WHERE p.space_id=? AND p.directory_id<>'self'")
            .bind(&space).fetch_one(&mut *c).await?;
        items.push(json!({"id":space,"title":row.try_get::<String,_>("title")?,"people":row.try_get::<i64,_>("people")?,"nodes":nodes,"memories":row.try_get::<i64,_>("memories")?,"summaries":row.try_get::<i64,_>("summaries")?,"edges":edges,"migration_errors":row.try_get::<i64,_>("migration_errors")?}));
    }
    Ok(items)
}

/// Imported history cannot start a maintenance job in a different channel.
pub async fn native_subject(
    c: &mut SqliteConnection,
    space: &str,
    person: &str,
) -> Result<Option<String>> {
    ensure!(valid_id(space), "记忆空间标识无效");
    Ok(sqlx::query_scalar("SELECT p.person_id FROM memory_space_people p JOIN memory_space_origins o ON o.person_id=p.person_id AND o.space_id=p.space_id WHERE p.space_id=?1 AND p.directory_id=COALESCE((SELECT directory_id FROM memory_space_people WHERE space_id=?1 AND person_id=?2),?2) ORDER BY (p.person_id=?2) DESC,p.person_id LIMIT 1").bind(space).bind(person).fetch_optional(c).await?)
}

#[cfg(test)]
mod tests;
