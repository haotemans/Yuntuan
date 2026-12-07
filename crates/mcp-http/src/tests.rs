use super::*;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
};

#[test]
fn sse_requires_complete_matching_events_and_keeps_split_utf8() {
    let data = b"event: message\ndata: {\"jsonrpc\":\"2.0\",\ndata: \"id\":3,\"result\":{\"tools\":[]}}\n\n";
    assert_eq!(
        parse_sse(data, 3).unwrap().unwrap()["result"]["tools"],
        json!([])
    );
    assert!(parse_sse(&data[..data.len() - 1], 3).unwrap().is_none());
    assert!(parse_sse(data, 4).unwrap().is_none());
    assert!(parse_sse(b"data: \xe4\xb8", 3).unwrap().is_none());
    assert!(parse_sse(b": keepalive\n\n", 3).unwrap().is_none());
    assert!(decode(json!({"jsonrpc":"2.0","id":2,"result":{}}), false, 1).is_err());
    let error = decode(
        json!({"jsonrpc":"2.0","id":1,"error":{"code":-1,"message":"private-token"}}),
        false,
        1,
    )
    .unwrap_err();
    assert!(!error.to_string().contains("private-token"));
}
#[test]
fn rejects_unsafe_endpoints_and_header_tokens() {
    for url in [
        "http://docs.qq.com/openapi/mcp",
        "https://x:y@docs.qq.com/openapi/mcp",
        "https://docs.qq.com/mcp?token=secret",
    ] {
        assert!(HttpMcpClient::new(url, "token").is_err());
    }
    assert!(HttpMcpClient::new("https://docs.qq.com/openapi/mcp", "").is_err());
    assert!(HttpMcpClient::new("https://docs.qq.com/openapi/mcp", "token\nother").is_err());
}
#[tokio::test]
async fn real_http_handshake_session_pagination_and_call_are_correlated() {
    for version in VERSIONS { negotiated_http_session(version, false).await; }
}

#[test]
fn unsupported_or_missing_protocol_is_rejected_without_private_data() {
    for value in [Value::Null, json!(42), json!("private-token"), json!("2099-01-01")] {
        let error=protocol_index(&value).unwrap_err().to_string();
        assert!(!error.contains("private-token"));
    }
    assert!(protocol_index(&json!("2099-01-01")).unwrap_err().to_string().contains("2099-01-01"));
}

#[tokio::test]
async fn connection_probe_does_not_require_remaining_catalog_pages() {
    negotiated_http_session(VERSION, true).await;
}

async fn negotiated_http_session(version: &'static str, probe: bool) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        for step in 0..(if probe { 3 } else { 5 }) {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            let (header_end, length);
            loop {
                let mut buf = [0; 4096];
                let n = stream.read(&mut buf).await.unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
                if let Some(i) = bytes.windows(4).position(|b| b == b"\r\n\r\n") {
                    header_end = i + 4;
                    let head = String::from_utf8_lossy(&bytes[..i]).to_ascii_lowercase();
                    assert!(head.contains("authorization: fixture-token"));
                    if step > 0 {
                        assert!(head.contains("mcp-session-id: session-one"));
                        assert!(head.contains(&format!("mcp-protocol-version: {version}")));
                    } else {
                        assert!(!head.contains("mcp-protocol-version:"));
                    }
                    length = head
                        .lines()
                        .find_map(|l| {
                            l.strip_prefix("content-length: ")
                                .and_then(|n| n.parse::<usize>().ok())
                        })
                        .unwrap();
                    break;
                }
            }
            while bytes.len() < header_end + length {
                let mut buf = [0; 4096];
                let n = stream.read(&mut buf).await.unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
            }
            let request: Value =
                serde_json::from_slice(&bytes[header_end..header_end + length]).unwrap();
            if step == 1 {
                assert_eq!(request["method"], "notifications/initialized");
                assert!(request.get("id").is_none());
                stream
                    .write_all(
                        b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    )
                    .await
                    .unwrap();
                continue;
            }
            let result = match step {
                0 => {
                    assert_eq!(request["method"], "initialize");
                    assert_eq!(request["params"]["protocolVersion"], VERSION);
                    json!({"protocolVersion":version})
                }
                2 => json!({"tools":(0..250).map(|n|json!({"name":format!("fixture_{n}"),"inputSchema":{"type":"object"}})).collect::<Vec<_>>(),"nextCursor":"page-two"}),
                3 => {
                    assert_eq!(request["params"]["cursor"], "page-two");
                    json!({"tools":[{"name":"search_space_file"}]})
                }
                _ => {
                    assert_eq!(request["method"], "tools/call");
                    assert_eq!(request["params"]["arguments"]["file_id"], "file-one");
                    json!({"content":[{"type":"text","text":"actual fixture text"}]})
                }
            };
            let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result});
            let body = if step == 4 {
                format!("event: message\ndata: {reply}\n\n")
            } else {
                reply.to_string()
            };
            let ct = if step == 4 {
                "text/event-stream"
            } else {
                "application/json"
            };
            let headers=format!("HTTP/1.1 200 OK\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nMcp-Session-Id: session-one\r\nConnection: close\r\n\r\n",body.len());
            stream.write_all(headers.as_bytes()).await.unwrap();
            for chunk in body.as_bytes().chunks(7) {
                stream.write_all(chunk).await.unwrap();
            }
        }
    });
    let mut client =
        HttpMcpClient::new("https://docs.qq.com/openapi/mcp", "fixture-token").unwrap();
    client.url = Url::parse(&format!("http://{addr}/mcp")).unwrap(); // test-only loopback; production requires HTTPS.
    if probe {
        client.probe_tools().await.unwrap(); // The fixture has 250 tools and a nextCursor; no next-page request is accepted.
    } else {
    assert_eq!(client.list_tools().await.unwrap().len(), 251);
    assert_eq!(
        client
            .call_tool("get_content", json!({"file_id":"file-one"}))
            .await
            .unwrap()["content"][0]["text"],
        "actual fixture text"
    );
    }
    server.await.unwrap();
}

#[tokio::test]
async fn chunked_response_is_bounded_before_collecting_an_unlimited_body() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut buf = [0; 4096];
        let mut request = Vec::new();
        loop {
            let n = stream.read(&mut buf).await.unwrap();
            assert!(n > 0);
            request.extend_from_slice(&buf[..n]);
            if let Some(i) = request.windows(4).position(|b| b == b"\r\n\r\n") {
                let headers = String::from_utf8_lossy(&request[..i]).to_ascii_lowercase();
                let length = headers
                    .lines()
                    .find_map(|l| {
                        l.strip_prefix("content-length: ")
                            .and_then(|n| n.parse::<usize>().ok())
                    })
                    .unwrap();
                if request.len() >= i + 4 + length {
                    break;
                }
            }
        }
        stream
            .write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n",
            )
            .await
            .unwrap();
        let chunk = vec![b'x'; 8192];
        for _ in 0..160 {
            if stream.write_all(&chunk).await.is_err() {
                break;
            }
        }
    });
    let mut client =
        HttpMcpClient::new("https://docs.qq.com/openapi/mcp", "fixture-token").unwrap();
    client.url = Url::parse(&format!("http://{addr}/mcp")).unwrap();
    let error = client
        .exchange("tools/list", json!({}), None, false)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("1 MiB"));
    server.await.unwrap();
}

#[test]
fn large_catalog_discovery_is_paged_searchable_and_schema_is_explicit() {
    use crate::catalog::{catalog_view, validate_catalog};
    let tools: Vec<_> = (0..600).map(|n| json!({"name":format!("fixture_{n:04}"),"description":format!("查询文档分组{}", ["甲","乙","丙"][n%3]),"inputSchema":{"type":"object","properties":{"private_schema":{"type":"string","description":"x".repeat(300)}}}})).collect();
    validate_catalog(&tools).unwrap();
    let first=catalog_view(&tools,&json!({})).unwrap();
    assert_eq!(first["total"],600);assert_eq!(first["tools"].as_array().unwrap().len(),20);
    assert_eq!(first["next_offset"],20);assert!(!first.to_string().contains("private_schema"));
    assert!(first.to_string().len()<16_000);
    let second=catalog_view(&tools,&json!({"offset":20})).unwrap();
    assert_ne!(first["tools"][0]["name"],second["tools"][0]["name"]);
    let found=catalog_view(&tools,&json!({"query":"分组丙","limit":40})).unwrap();
    assert_eq!(found["matched"],200);assert_eq!(found["tools"].as_array().unwrap().len(),40);
    let single=catalog_view(&tools,&json!({"name":"fixture_0599"})).unwrap();
    assert!(single["tool"]["inputSchema"]["properties"]["private_schema"].is_object());
    assert!(catalog_view(&tools,&json!({"name":"missing"})).is_err());
    let mut duplicate=tools.clone();duplicate.push(tools[0].clone());assert!(validate_catalog(&duplicate).is_err());
    let mut malformed=tools.clone();malformed[0]["inputSchema"]=Value::Null;assert!(validate_catalog(&malformed).is_err());
    assert!(validate_catalog(&vec![json!({});2049]).is_err());
    assert!(validate_catalog(&[json!({"name":"huge","inputSchema":{},"description":"x".repeat(catalog::MAX_CATALOG_BYTES)})]).is_err());
}
