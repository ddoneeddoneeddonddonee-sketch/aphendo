//! Stand-in for the remote codex MCP server: `cargo run -p core --example fake_mcp`.
//! Serves `extract_todos`, `draft_weekly_report`, `split_todo` and `character_chat` on http://127.0.0.1:8787/mcp, requires
//! `Bearer devtoken`, waits FAKE_DELAY seconds (default 3), and returns fixed todos dated off
//! `today`, or each report item's title turned into a sentence.
use axum::{extract::Request, http::StatusCode, middleware::Next, response::Response};
use chrono::{Duration, NaiveDate};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::CallToolResult;
use rmcp::transport::streamable_http_server::{session::local::LocalSessionManager, StreamableHttpService};
use rmcp::{schemars, tool, tool_router};

#[derive(Clone)]
struct Fake;

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct Args {
    image_base64: String,
    mime_type: String,
    today: String,
}

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct Item {
    title: String,
}

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct ReportArgs {
    done: Vec<Item>,
    planned: Vec<Item>,
}

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct SplitArgs {
    title: String,
    due: Option<String>,
    today: String,
}

#[derive(serde::Deserialize, schemars::JsonSchema)]
struct ChatArgs {
    character: String,
    message: String,
    context: Vec<serde_json::Value>,
}

async fn fake_delay() {
    let delay = std::env::var("FAKE_DELAY").ok().and_then(|s| s.parse().ok()).unwrap_or(3);
    tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
}

#[tool_router(server_handler)]
impl Fake {
    #[tool(description = "Split a todo into 3-5 steps.")]
    async fn split_todo(&self, Parameters(a): Parameters<SplitArgs>) -> Result<CallToolResult, String> {
        let today = NaiveDate::parse_from_str(&a.today, "%Y-%m-%d").map_err(|e| e.to_string())?;
        let due = a.due.map(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").map_err(|e| e.to_string())).transpose()?;
        fake_delay().await;
        const STEPS: [&str; 5] = ["범위 확인", "자료 모으기", "초안 작성", "검토 받기", "마무리 제출"];
        let n = 3 + a.title.chars().count() % 3;
        let steps: Vec<_> = STEPS[..n]
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let due = due.map(|d| (d - Duration::days((n - 1 - i) as i64)).max(today));
                serde_json::json!({ "title": format!("{} {s}", a.title), "due": due })
            })
            .collect();
        Ok(CallToolResult::structured(serde_json::json!({ "steps": steps })))
    }

    #[tool(description = "Reply as a character about the given todos.")]
    async fn character_chat(&self, Parameters(a): Parameters<ChatArgs>) -> Result<CallToolResult, String> {
        let (name, line) = match a.character.as_str() {
            "eaty" => ("이티", "바로 시작해요"),
            "norty" => ("노티", "마감 잊지 마세요"),
            "weaty" => ("웨티", "순서부터 잡아볼까요"),
            "sophie" => ("쏘피", "정말 잘하고 있어요"),
            other => return Err(format!("unknown character: {other}")),
        };
        fake_delay().await;
        let reply = format!("{name}: \"{}\" 말씀이군요. 할 일 {}개를 봤어요. {line}!", a.message, a.context.len());
        Ok(CallToolResult::structured(serde_json::json!({ "reply": reply })))
    }

    #[tool(description = "Draft weekly report sentences.")]
    async fn draft_weekly_report(&self, Parameters(a): Parameters<ReportArgs>) -> Result<CallToolResult, String> {
        fake_delay().await;
        let lines = |items: Vec<Item>, end: &str| items.into_iter().map(|i| format!("{} {end}", i.title)).collect::<Vec<_>>();
        Ok(CallToolResult::structured(serde_json::json!({ "done": lines(a.done, "완료"), "planned": lines(a.planned, "예정") })))
    }

    #[tool(description = "Extract todos from a screenshot.")]
    async fn extract_todos(&self, Parameters(a): Parameters<Args>) -> Result<CallToolResult, String> {
        let today = NaiveDate::parse_from_str(&a.today, "%Y-%m-%d").map_err(|e| e.to_string())?;
        if a.image_base64.is_empty() || !a.mime_type.starts_with("image/") {
            return Err("bad image".into());
        }
        fake_delay().await;
        let d = |days: i64| (today + Duration::days(days)).format("%Y-%m-%d").to_string();
        let n = a.image_base64.len() % 2;
        Ok(CallToolResult::structured(serde_json::json!({ "todos": [
            { "title": "정보보안 서약서 제출", "due": d(-1), "detail": "인사팀 메일 회신" },
            { "title": "연말정산 서류 업로드", "due": d(0), "detail": "홈택스 PDF" },
            { "title": "부서 워크숍 참석 여부 회신", "due": d(2), "detail": null },
            { "title": format!("법정의무교육 이수 ({n})"), "due": d(20), "detail": "온라인 4시간" },
            { "title": "사내 동호회 신청", "due": null, "detail": null }
        ]})))
    }
}

async fn require_token(req: Request, next: Next) -> Result<Response, StatusCode> {
    match req.headers().get("authorization").and_then(|v| v.to_str().ok()) {
        Some("Bearer devtoken") => Ok(next.run(req).await),
        _ => Err(StatusCode::UNAUTHORIZED),
    }
}

#[tokio::main]
async fn main() {
    let mcp = StreamableHttpService::new(|| Ok(Fake), LocalSessionManager::default().into(), Default::default());
    let app = axum::Router::new()
        .nest_service("/mcp", mcp)
        .layer(axum::middleware::from_fn(require_token));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:8787").await.unwrap();
    println!("fake MCP on http://127.0.0.1:8787/mcp");
    axum::serve(listener, app).await.unwrap();
}
