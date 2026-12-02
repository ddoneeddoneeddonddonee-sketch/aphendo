//! Routes for projects and for a todo's checklist and comments.
use super::{doc_text, internal, remote, store, ApiResult, App};
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{delete, get, patch, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use store::Refused;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/projects", post(create_project))
        .route("/api/projects/draft", post(draft_project))
        .route("/api/projects/import", post(import_project))
        .route("/api/projects/{id}/source", get(source_doc))
        .route("/api/projects/{id}", patch(edit_project).delete(delete_project))
        .route("/api/projects/{id}/stages", post(add_stage))
        .route("/api/projects/{id}/stages/{stage}", patch(edit_stage).delete(delete_stage))
        .route("/api/projects/{id}/stages/{stage}/todos", post(add_to_stage))
        .route("/api/projects/{id}/stages/{stage}/suggest", post(suggest))
        .route("/api/projects/{id}/place", put(place))
        .route("/api/projects/{id}/todos/{todo}", delete(unlink))
        .route("/api/todos/{id}/checklist", post(add_check))
        .route("/api/todos/{id}/checklist/{item}", patch(edit_check).delete(remove_check))
        .route("/api/todos/{id}/notes", post(add_note))
        .route("/api/todos/{id}/notes/{note}", patch(edit_note).delete(delete_note))
}

/// 201 with the body, 204 without one, or the refusal as a status and its Korean text.
pub(super) fn answer<T: Serialize>(created: bool, r: std::io::Result<Result<T, Refused>>) -> ApiResult {
    match r.map_err(internal)? {
        Ok(v) if created => Ok((StatusCode::CREATED, Json(v)).into_response()),
        Ok(_) => Ok(StatusCode::NO_CONTENT.into_response()),
        Err(Refused::Missing(m)) => Err((StatusCode::NOT_FOUND, m.into())),
        Err(Refused::Invalid(m)) => Err((StatusCode::BAD_REQUEST, m.into())),
        Err(Refused::Rule(m)) => Err((StatusCode::BAD_REQUEST, m)),
        Err(Refused::Conflict(m)) => Err((StatusCode::CONFLICT, m.into())),
    }
}

#[derive(Deserialize)]
struct NewProject {
    name: String,
    /// Both are required; absent ones are refused with a Korean message rather than a parse error.
    #[serde(default)]
    start: Option<chrono::NaiveDate>,
    #[serde(default)]
    end: Option<chrono::NaiveDate>,
    #[serde(default)]
    stages: Vec<String>,
    /// Makes this todo the first task of the first stage.
    #[serde(default)]
    todo_id: Option<String>,
}

async fn create_project(State(app): State<App>, Json(p): Json<NewProject>) -> ApiResult {
    answer(true, app.store.create_project(&p.name, p.start, p.end, p.stages, p.todo_id))
}

/// The name and/or the period; a period given in part is completed from the stored one.
#[derive(Deserialize)]
struct ProjectPatch {
    name: Option<String>,
    start: Option<chrono::NaiveDate>,
    end: Option<chrono::NaiveDate>,
}

async fn edit_project(State(app): State<App>, Path(id): Path<String>, Json(p): Json<ProjectPatch>) -> ApiResult {
    answer(false, app.store.edit_project(&id, p.name.as_deref(), p.start, p.end))
}

/// The kept source document goes with the project.
async fn delete_project(State(app): State<App>, Path(id): Path<String>) -> ApiResult {
    let source = app.store.snapshot().projects.into_iter().find(|p| p.id == id).and_then(|p| p.source);
    answer(false, app.store.delete_project(&id))?;
    if source.is_some() {
        let _ = tokio::fs::remove_dir_all(app.dir.join("projects").join(&id)).await;
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Larger documents are refused before reading, so the import can carry the file back as base64 under the
/// body limit.
const MAX_DOC_BYTES: usize = 20 * 1024 * 1024;
/// About 30 pages of dense Korean text: enough for a plan, and a bounded AI call.
const MAX_DOC_CHARS: usize = 60_000;

#[derive(Deserialize)]
struct DocName {
    filename: String,
}

#[derive(Serialize)]
struct DraftSource {
    filename: String,
    chars: usize,
    truncated: bool,
}

/// The document's text goes to the AI and a suggested project comes back. Nothing is stored, not even the
/// file: the import request carries it again.
async fn draft_project(State(app): State<App>, Query(q): Query<DocName>, body: Bytes) -> ApiResult {
    if body.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "빈 파일입니다".into()));
    }
    if body.len() > MAX_DOC_BYTES {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, "20MB 이하 문서만 넣을 수 있습니다".into()));
    }
    let name = q.filename.clone();
    let text = tokio::task::spawn_blocking(move || doc_text::extract(&name, &body)).await.map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let text = text.map_err(|r| match r {
        doc_text::Refusal::Unsupported(m) => (StatusCode::UNSUPPORTED_MEDIA_TYPE, m.to_string()),
        doc_text::Refusal::Unreadable(m) => (StatusCode::UNPROCESSABLE_ENTITY, m.to_string()),
    })?;
    let (sent, truncated) = doc_text::clip(&text, MAX_DOC_CHARS);
    let cfg = remote::Config::load(&app.dir).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let today = chrono::Local::now().date_naive();
    let draft = remote::draft_project(&cfg, sent, &q.filename, today).await.map_err(|e| (StatusCode::BAD_GATEWAY, e))?;
    let source = DraftSource { filename: q.filename, chars: text.chars().count(), truncated };
    Ok(Json(serde_json::json!({ "draft": draft, "source": source })).into_response())
}

#[derive(Deserialize)]
struct Import {
    draft: remote::ProjectDraft,
    source: Upload,
}

#[derive(Deserialize)]
struct Upload {
    filename: String,
    data_base64: String,
}

/// A name safe to create on Windows and macOS: no folders, no reserved characters or device names, a sane
/// length.
fn safe_name(filename: &str) -> String {
    let base = filename.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base.chars().map(|c| if c.is_control() || r#"<>:"|?*"#.contains(c) { '_' } else { c }).collect();
    let cleaned = cleaned.trim().trim_matches('.').trim();
    let (stem, ext) = cleaned.rsplit_once('.').unwrap_or((cleaned, ""));
    let stem: String = stem.chars().take(100).collect();
    let upper = stem.to_ascii_uppercase();
    let device = ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str()) || (upper.len() == 4 && (upper.starts_with("COM") || upper.starts_with("LPT")));
    let stem = if stem.is_empty() || device { format!("_{stem}") } else { stem };
    if ext.is_empty() { stem } else { format!("{stem}.{ext}") }
}

/// The confirmed draft becomes a project in one store write, with a copy of its document kept beside it.
async fn import_project(State(app): State<App>, Json(p): Json<Import>) -> ApiResult {
    use base64::Engine;
    if doc_text::DocKind::of(&p.source.filename).is_none() {
        return Err((StatusCode::UNSUPPORTED_MEDIA_TYPE, doc_text::OTHER_UNSUPPORTED.into()));
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(p.source.data_base64.as_bytes()).map_err(|_| (StatusCode::BAD_REQUEST, "첨부 문서를 읽을 수 없습니다".into()))?;
    let id = store::new_id();
    let stored_as = format!("projects/{id}/{}", safe_name(&p.source.filename));
    let path = app.dir.join(&stored_as);
    let folder = app.dir.join("projects").join(&id);
    tokio::fs::create_dir_all(&folder).await.map_err(internal)?;
    tokio::fs::write(&path, &bytes).await.map_err(internal)?;
    let source = store::SourceDoc { filename: p.source.filename, stored_as, added_at: chrono::Utc::now() };
    let r = app.store.import_project(id, &p.draft, source);
    if !matches!(r, Ok(Ok(_))) {
        let _ = tokio::fs::remove_dir_all(&folder).await;
    }
    answer(true, r)
}

/// RFC 5987 percent-encoding, for a Korean file name in Content-Disposition.
fn encode_filename(name: &str) -> String {
    name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

async fn source_doc(State(app): State<App>, Path(id): Path<String>) -> ApiResult {
    let Some(s) = app.store.snapshot().projects.into_iter().find(|p| p.id == id).and_then(|p| p.source) else {
        return Err((StatusCode::NOT_FOUND, "근거 문서가 없습니다".into()));
    };
    let bytes = tokio::fs::read(app.dir.join(&s.stored_as)).await.map_err(|_| (StatusCode::NOT_FOUND, "근거 문서 파일이 없습니다".into()))?;
    let mime = doc_text::DocKind::of(&s.filename).map_or("application/octet-stream", |k| k.mime());
    let ascii: String = safe_name(&s.filename).chars().map(|c| if c.is_ascii() && c != '"' { c } else { '_' }).collect();
    let disposition = format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{}", encode_filename(&s.filename));
    Ok(([(header::CONTENT_TYPE, mime.to_string()), (header::CONTENT_DISPOSITION, disposition)], bytes).into_response())
}

#[derive(Deserialize)]
struct NewStage {
    name: String,
    #[serde(default)]
    index: Option<usize>,
}

async fn add_stage(State(app): State<App>, Path(id): Path<String>, Json(p): Json<NewStage>) -> ApiResult {
    answer(true, app.store.add_stage(&id, &p.name, p.index))
}

#[derive(Deserialize)]
struct StagePatch {
    name: Option<String>,
    index: Option<usize>,
}

async fn edit_stage(State(app): State<App>, Path((id, stage)): Path<(String, String)>, Json(p): Json<StagePatch>) -> ApiResult {
    answer(false, app.store.edit_stage(&id, &stage, p.name, p.index))
}

#[derive(Deserialize)]
struct MoveTo {
    move_to: Option<String>,
}

async fn delete_stage(State(app): State<App>, Path((id, stage)): Path<(String, String)>, Query(q): Query<MoveTo>) -> ApiResult {
    answer(false, app.store.delete_stage(&id, &stage, q.move_to.as_deref()))
}

#[derive(Deserialize)]
struct StageTodo {
    #[serde(flatten)]
    todo: crate::remote::ExtractedTodo,
    #[serde(default)]
    priority: u8,
    #[serde(default)]
    index: Option<usize>,
}

/// The new todo, and the listed todos it resembles (added anyway; shown so the user can check).
#[derive(Serialize)]
struct StageAdded {
    todo: store::Todo,
    matches: Vec<store::Match>,
}

async fn add_to_stage(State(app): State<App>, Path((id, stage)): Path<(String, String)>, Json(p): Json<StageTodo>) -> ApiResult {
    if p.priority > 3 {
        return Err((StatusCode::BAD_REQUEST, "중요도는 0~3".into()));
    }
    let r = app.store.add_to_stage(&id, &stage, p.index, p.todo, p.priority);
    answer(true, r.map(|r| r.map(|(todo, matches)| StageAdded { todo, matches })))
}

/// The kept source document's text, or "" when the project has none or it can no longer be read: suggestions
/// then rest on the stage names and tasks alone.
async fn source_text(app: &App, source: Option<&store::SourceDoc>) -> String {
    let Some(s) = source else { return String::new() };
    let Ok(bytes) = tokio::fs::read(app.dir.join(&s.stored_as)).await else { return String::new() };
    let name = s.filename.clone();
    let text = tokio::task::spawn_blocking(move || doc_text::extract(&name, &bytes)).await.ok().and_then(Result::ok).unwrap_or_default();
    doc_text::clip(&text, MAX_DOC_CHARS).0.to_string()
}

#[derive(Serialize)]
struct DueFor {
    todo_id: String,
    title: String,
    due: chrono::NaiveDate,
}

/// Ideas for one stage: tasks it might add, and dates for its tasks that have none. Nothing is stored.
/// A suggested date names its task by title; it maps to that task's id, and a title that is not an
/// undated task of the stage is dropped.
async fn suggest(State(app): State<App>, Path((id, stage_id)): Path<(String, String)>) -> ApiResult {
    let data = app.store.snapshot();
    let Some(project) = data.projects.iter().find(|p| p.id == id) else { return Err((StatusCode::NOT_FOUND, "없는 프로젝트".into())) };
    let Some(chosen) = project.stages.iter().find(|s| s.id == stage_id) else { return Err((StatusCode::NOT_FOUND, "없는 단계".into())) };
    let todos: std::collections::HashMap<_, _> = data.todos.iter().map(|t| (t.id.as_str(), t)).collect();
    let views: Vec<_> = project
        .stages
        .iter()
        .map(|s| remote::StageView {
            name: s.name.clone(),
            tasks: s.todo_ids.iter().filter_map(|i| todos.get(i.as_str())).map(|t| remote::StageTask { title: t.title.clone(), due: t.due, done: t.done }).collect(),
        })
        .collect();
    let undated: Vec<_> = chosen.todo_ids.iter().filter_map(|i| todos.get(i.as_str())).filter(|t| t.due.is_none() && !t.done).collect();
    let text = source_text(&app, project.source.as_ref()).await;
    let cfg = remote::Config::load(&app.dir).map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let today = chrono::Local::now().date_naive();
    let got = remote::suggest_tasks(&cfg, &project.name, &views, &chosen.name, &text, today).await.map_err(|e| (StatusCode::BAD_GATEWAY, e))?;
    let dues: Vec<_> = got
        .dues
        .into_iter()
        .filter_map(|d| Some(DueFor { todo_id: undated.iter().find(|t| t.title.trim() == d.title)?.id.clone(), title: d.title, due: d.due? }))
        .collect();
    Ok(Json(serde_json::json!({ "tasks": got.tasks, "dues": dues, "from_document": !text.is_empty() })).into_response())
}

#[derive(Deserialize)]
struct Place {
    todo_id: String,
    stage_id: String,
    index: usize,
}

async fn place(State(app): State<App>, Path(id): Path<String>, Json(p): Json<Place>) -> ApiResult {
    answer(false, app.store.place(&id, &p.todo_id, &p.stage_id, p.index))
}

async fn unlink(State(app): State<App>, Path((id, todo)): Path<(String, String)>) -> ApiResult {
    answer(false, app.store.unlink(&id, &todo))
}

#[derive(Deserialize)]
struct Text {
    text: String,
}

async fn add_check(State(app): State<App>, Path(id): Path<String>, Json(p): Json<Text>) -> ApiResult {
    answer(true, app.store.add_check(&id, &p.text))
}

async fn edit_check(State(app): State<App>, Path((id, item)): Path<(String, String)>, Json(p): Json<store::CheckPatch>) -> ApiResult {
    answer(false, app.store.edit_check(&id, &item, p))
}

async fn remove_check(State(app): State<App>, Path((id, item)): Path<(String, String)>) -> ApiResult {
    answer(false, app.store.remove_check(&id, &item))
}

async fn add_note(State(app): State<App>, Path(id): Path<String>, Json(p): Json<Text>) -> ApiResult {
    answer(true, app.store.add_note(&id, &p.text))
}

async fn edit_note(State(app): State<App>, Path((id, note)): Path<(String, String)>, Json(p): Json<Text>) -> ApiResult {
    answer(false, app.store.edit_note(&id, &note, &p.text))
}

async fn delete_note(State(app): State<App>, Path((id, note)): Path<(String, String)>) -> ApiResult {
    answer(false, app.store.delete_note(&id, &note))
}

#[cfg(test)]
mod tests {
    use axum::body::{to_bytes, Body};
    use axum::http::{header, Request, StatusCode};
    use serde_json::{json, Value};
    use tower::ServiceExt;

    async fn send(app: &axum::Router, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
        let req = Request::builder().method(method).uri(uri).header(header::CONTENT_TYPE, "application/json");
        let req = req.body(body.map_or(Body::empty(), |b| Body::from(b.to_string()))).unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into())))
    }

    async fn upload(app: &axum::Router, filename: &str, bytes: Vec<u8>) -> (StatusCode, Value) {
        let uri = format!("/api/projects/draft?filename={}", super::encode_filename(filename));
        let req = Request::post(uri).header(header::CONTENT_TYPE, "application/octet-stream").body(Body::from(bytes)).unwrap();
        let res = app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into())))
    }

    #[tokio::test]
    async fn a_document_becomes_a_suggestion_and_only_the_confirmed_import_is_stored() {
        use base64::Engine;
        use crate::doc_text::tests::{hwpx_of, para, table};
        crate::tests::stub_server();
        let dir = std::env::temp_dir().join(format!("ct-doc-api-{}", crate::store::new_id()));
        let app = crate::router(dir.clone()).unwrap();
        let doc = hwpx_of(&[&format!("{}{}", para("AX브릿지 운영 계획"), table(&[&["항목", "일정"], &["계획서 제출", "26.08.31."]]))]);
        let empty = send(&app, "GET", "/api/state", None).await.1;

        let (s, v) = upload(&app, "운영 계획.hwpx", doc.clone()).await;
        assert_eq!(s, StatusCode::OK, "{v}");
        let chars = "AX브릿지 운영 계획\n항목 | 일정\n계획서 제출 | 26.08.31.".chars().count();
        assert_eq!(v["source"], json!({ "filename": "운영 계획.hwpx", "chars": chars, "truncated": false }));
        assert_eq!(v["draft"]["name"], format!("AX브릿지 운영 계획 ({chars}자)"), "the AI got the extracted text");
        assert_eq!(v["draft"]["stages"][0]["tasks"], json!([{ "title": "계획서 제출", "due": "2026-08-31", "detail": null }, { "title": "결과 보고", "due": null, "detail": null }]));
        assert_eq!(v["draft"]["period"], json!({ "start": "2026-08-01", "end": "2027-02-28" }), "the period the server read comes through");
        assert_eq!(send(&app, "GET", "/api/state", None).await.1, empty, "a draft stores nothing");
        assert!(!dir.join("projects").exists(), "nor keeps the file");

        let long = hwpx_of(&[&para(&"가".repeat(60_005))]);
        let (_, v) = upload(&app, "긴 문서.hwpx", long).await;
        assert_eq!((v["source"]["truncated"].clone(), v["draft"]["name"].as_str().unwrap().ends_with("(60000자)")), (json!(true), true));

        let (s, msg) = upload(&app, "계획.docx", b"PK".to_vec()).await;
        assert_eq!((s, msg.as_str().unwrap()), (StatusCode::UNSUPPORTED_MEDIA_TYPE, crate::doc_text::OTHER_UNSUPPORTED));
        let (s, _) = upload(&app, "계획.hwp", b"\xd0\xcf\x11\xe0".to_vec()).await;
        assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "a broken .hwp is read and refused, not turned away by kind");
        let (s, _) = upload(&app, "blank.hwpx", hwpx_of(&[&para(" ")])).await;
        assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);

        let mut draft = v["draft"].clone();
        draft["name"] = json!("AX브릿지");
        let file = json!({ "filename": "운영 계획.hwpx", "data_base64": base64::engine::general_purpose::STANDARD.encode(&doc) });
        draft["stages"][0]["tasks"][1]["title"] = json!(" ");
        let (s, _) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        draft["stages"][0]["tasks"][1]["title"] = json!("결과 보고");
        let (s, msg) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!((s, msg.as_str().unwrap()), (StatusCode::BAD_REQUEST, "'결과 보고': 업무 날짜를 정하세요"), "an undated task is refused");
        draft["stages"][0]["tasks"][1]["due"] = json!("2027-03-01");
        let (s, msg) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!((s, msg.as_str().unwrap()), (StatusCode::BAD_REQUEST, "'결과 보고': 업무 날짜는 프로젝트 기간(2026-08-01 ~ 2027-02-28) 안이어야 합니다"));
        draft["stages"][0]["tasks"][1]["due"] = json!("2027-02-28");
        let no_period = draft["period"].take();
        let (s, _) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "no period");
        draft["period"] = json!({ "start": "2026-08-01", "end": null });
        let (s, _) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "half a period");
        draft["period"] = no_period;
        assert_eq!(send(&app, "GET", "/api/state", None).await.1, empty, "a refused import stores nothing");
        assert_eq!(std::fs::read_dir(dir.join("projects")).unwrap().count(), 0, "and keeps no file");

        let (s, p) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!(s, StatusCode::CREATED, "{p}");
        assert_eq!((p["start"].clone(), p["end"].clone()), (json!("2026-08-01"), json!("2027-02-28")));
        let state = send(&app, "GET", "/api/state", None).await.1;
        assert_eq!(state["projects"].as_array().unwrap().len(), 1);
        assert_eq!(state["projects"][0]["source"]["filename"], "운영 계획.hwpx");
        let titles: Vec<_> = state["todos"].as_array().unwrap().iter().map(|t| (t["title"].as_str().unwrap(), t["due"].clone())).collect();
        assert_eq!(titles, [("계획서 제출", json!("2026-08-31")), ("결과 보고", json!("2027-02-28"))]);

        let pid = p["id"].as_str().unwrap();
        let res = app.clone().oneshot(Request::get(format!("/api/projects/{pid}/source")).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CONTENT_TYPE], "application/hwp+zip");
        assert!(res.headers()[header::CONTENT_DISPOSITION].to_str().unwrap().ends_with("filename*=UTF-8''%EC%9A%B4%EC%98%81%20%EA%B3%84%ED%9A%8D.hwpx"));
        assert_eq!(to_bytes(res.into_body(), usize::MAX).await.unwrap(), doc, "the kept copy is the uploaded file");

        let (s, _) = send(&app, "DELETE", &format!("/api/projects/{pid}"), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        assert!(!dir.join("projects").join(pid).exists(), "the document goes with its project");
    }

    /// A store written before periods existed: one project of three tasks, two of them undated.
    fn legacy_store(dir: &std::path::Path) {
        let todo = |id: &str, title: &str, due: Value| json!({ "id": id, "capture_id": "", "title": title, "due": due, "sender": null, "method": null, "contact": null, "detail": null,
            "done": false, "done_at": null, "done_note": null, "priority": 0, "repeat": null, "created_at": "2026-10-01T00:00:00Z",
            "extra_captures": [], "parent_id": null, "started_at": null, "updated_at": null, "history": [] });
        std::fs::create_dir_all(dir).unwrap();
        let old = json!({
            "captures": [], "calls": [], "pending": [], "reports": [],
            "todos": [todo("t1", "예산 계획서 취합", Value::Null), todo("t2", "안내문 발송", json!("2026-12-10")), todo("t3", "다른 단계의 업무", Value::Null)],
            "projects": [{ "id": "p1", "name": "브릿지", "created_at": "2026-11-20T00:00:00Z", "notes": [],
                "stages": [{ "id": "s1", "name": "접수", "todo_ids": ["t1", "t2"] }, { "id": "s2", "name": "심사", "todo_ids": ["t3"] }] }]
        });
        std::fs::write(dir.join("store.json"), serde_json::to_vec_pretty(&old).unwrap()).unwrap();
    }

    #[tokio::test]
    async fn suggestions_name_the_stage_and_its_undated_tasks_and_store_nothing() {
        use base64::Engine;
        use crate::doc_text::tests::{hwpx_of, para};
        crate::tests::stub_server();
        let dir = std::env::temp_dir().join(format!("ct-suggest-api-{}", crate::store::new_id()));
        legacy_store(&dir);
        let app = crate::router(dir.clone()).unwrap();
        let (pid, first, second) = ("p1", "s1", "s2");
        let url = |stage: &str| format!("/api/projects/{pid}/stages/{stage}/suggest");
        let (undated, other) = ("t1", json!({ "todo": { "id": "t3" } }));
        let before = send(&app, "GET", "/api/state", None).await.1;

        let (s, v) = send(&app, "POST", &url(first), None).await;
        assert_eq!(s, StatusCode::OK, "{v}");
        assert_eq!(v["tasks"], json!([
            { "title": "접수 점검 (0자, 기존 2개)", "due": "2026-12-20", "detail": null },
            { "title": "결과 보고", "due": null, "detail": "학과별" },
        ]), "blank and repeated titles are dropped, a malformed date is dropped but the task stays");
        assert_eq!(v["dues"], json!([{ "todo_id": undated, "title": "예산 계획서 취합", "due": "2026-12-15" }]), "a date maps to its undated task; a title the stage lacks is dropped");
        assert_eq!(v["from_document"], false);
        assert_eq!(send(&app, "GET", "/api/state", None).await.1, before, "suggesting stores nothing");
        let (_, v) = send(&app, "POST", &url(second), None).await;
        assert_eq!((v["dues"].clone(), v["tasks"][0]["title"].clone()), (json!([{ "todo_id": other["todo"]["id"], "title": "다른 단계의 업무", "due": "2026-12-15" }]), json!("심사 점검 (0자, 기존 1개)")), "each stage gets its own");

        let (s, _) = send(&app, "POST", &url("nope"), None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
        let (s, _) = send(&app, "POST", &format!("/api/projects/nope/stages/{first}/suggest"), None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);

        let doc = hwpx_of(&[&para("AX브릿지 운영 계획")]);
        let draft = json!({ "name": "문서 프로젝트", "period": { "start": "2026-08-01", "end": "2027-02-28" }, "stages": [{ "name": "접수", "tasks": [] }] });
        let file = json!({ "filename": "운영 계획.hwpx", "data_base64": base64::engine::general_purpose::STANDARD.encode(&doc) });
        let (s, p) = send(&app, "POST", "/api/projects/import", Some(json!({ "draft": draft, "source": file }))).await;
        assert_eq!(s, StatusCode::CREATED, "{p}");
        let (s, v) = send(&app, "POST", &format!("/api/projects/{}/stages/{}/suggest", p["id"].as_str().unwrap(), p["stages"][0]["id"].as_str().unwrap()), None).await;
        assert_eq!(s, StatusCode::OK, "{v}");
        assert_eq!((v["from_document"].clone(), v["tasks"][0]["title"].clone()), (json!(true), json!("접수 점검 (11자, 기존 0개)")), "the kept document's text goes with the request");
    }

    #[test]
    fn stored_names_stay_inside_their_folder() {
        assert_eq!(super::safe_name("..\\..\\evil/계획?.hwpx"), "계획_.hwpx");
        assert_eq!(super::safe_name("CON.pdf"), "_CON.pdf");
        assert_eq!(super::safe_name("../.."), "_");
    }

    #[tokio::test]
    async fn a_project_is_driven_over_http_and_shows_in_state() {
        let app = crate::router(std::env::temp_dir().join(format!("ct-proj-api-{}", crate::store::new_id()))).unwrap();
        let (s, p) = send(&app, "POST", "/api/projects", Some(json!({ "name": "브릿지", "start": "2026-01-01", "end": "2026-12-31", "stages": ["접수", "심사"] }))).await;
        assert_eq!(s, StatusCode::CREATED, "{p}");
        let (pid, first, second) = (p["id"].as_str().unwrap(), p["stages"][0]["id"].as_str().unwrap(), p["stages"][1]["id"].as_str().unwrap());

        let (s, added) = send(&app, "POST", &format!("/api/projects/{pid}/stages/{first}/todos"), Some(json!({ "title": "심사지 작성", "due": "2026-05-01" }))).await;
        assert_eq!(s, StatusCode::CREATED, "{added}");
        let tid = added["todo"]["id"].as_str().unwrap();

        let (s, msg) = send(&app, "DELETE", &format!("/api/projects/{pid}/stages/{first}"), None).await;
        assert_eq!(s, StatusCode::CONFLICT, "{msg}");
        let (s, _) = send(&app, "PUT", &format!("/api/projects/{pid}/place"), Some(json!({ "todo_id": tid, "stage_id": second, "index": 0 }))).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        let (s, _) = send(&app, "DELETE", &format!("/api/projects/{pid}/stages/{first}"), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT, "an empty stage deletes");

        let (s, item) = send(&app, "POST", &format!("/api/todos/{tid}/checklist"), Some(json!({ "text": "배점 확인" }))).await;
        assert_eq!(s, StatusCode::CREATED);
        let (s, _) = send(&app, "PATCH", &format!("/api/todos/{tid}/checklist/{}", item["id"].as_str().unwrap()), Some(json!({ "done": true }))).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        let (s, _) = send(&app, "POST", &format!("/api/todos/{tid}/notes"), Some(json!({ "text": "배점 수정본 첨부" }))).await;
        assert_eq!(s, StatusCode::CREATED);
        let (s, _) = send(&app, "POST", &format!("/api/todos/{tid}/notes"), Some(json!({ "text": " " }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);

        let (_, state) = send(&app, "GET", "/api/state", None).await;
        assert_eq!(state["projects"][0]["stages"], json!([{ "id": second, "name": "심사", "todo_ids": [tid] }]));
        let t = &state["todos"][0];
        assert_eq!((t["checklist"][0]["done"].clone(), t["notes"][0]["text"].clone()), (json!(true), json!("배점 수정본 첨부")));
        let kinds: Vec<_> = t["history"].as_array().unwrap().iter().map(|c| c["kind"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["project_linked", "stage_moved", "checklist_added", "checklist_checked"]);

        let (s, _) = send(&app, "DELETE", &format!("/api/projects/{pid}/todos/{tid}"), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        let (s, _) = send(&app, "DELETE", &format!("/api/projects/{pid}"), None).await;
        assert_eq!(s, StatusCode::NO_CONTENT);
        let (_, state) = send(&app, "GET", "/api/state", None).await;
        assert_eq!((state["projects"].clone(), state["todos"].as_array().unwrap().len()), (json!([]), 1), "the todo outlives its project");
        let (s, _) = send(&app, "DELETE", &format!("/api/projects/{pid}"), None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn a_period_is_required_and_holds_every_task_date() {
        let app = crate::router(std::env::temp_dir().join(format!("ct-period-api-{}", crate::store::new_id()))).unwrap();
        let empty = send(&app, "GET", "/api/state", None).await.1;
        for body in [json!({ "name": "a" }), json!({ "name": "a", "start": "2026-01-01" }), json!({ "name": "a", "start": "2026-05-01", "end": "2026-04-30" })] {
            let (s, msg) = send(&app, "POST", "/api/projects", Some(body)).await;
            assert_eq!(s, StatusCode::BAD_REQUEST, "{msg}");
            assert!(msg.as_str().is_some_and(|m| m.contains("시작일")), "{msg}");
        }
        assert_eq!(send(&app, "GET", "/api/state", None).await.1, empty, "nothing was created");

        let (_, p) = send(&app, "POST", "/api/projects", Some(json!({ "name": "브릿지", "start": "2026-03-01", "end": "2026-08-31", "stages": ["접수"] }))).await;
        let (pid, st) = (p["id"].as_str().unwrap(), p["stages"][0]["id"].as_str().unwrap());
        let add = |due: Value| {
            let app = app.clone();
            let uri = format!("/api/projects/{pid}/stages/{st}/todos");
            async move { send(&app, "POST", &uri, Some(json!({ "title": "업무", "due": due }))).await }
        };
        assert_eq!(add(Value::Null).await, (StatusCode::BAD_REQUEST, json!("업무 날짜를 정하세요")));
        let (s, msg) = add(json!("2026-09-01")).await;
        assert_eq!((s, msg), (StatusCode::BAD_REQUEST, json!("업무 날짜는 프로젝트 기간(2026-03-01 ~ 2026-08-31) 안이어야 합니다")));
        assert_eq!(send(&app, "POST", &format!("/api/projects/{pid}/stages/{st}/todos"), Some(json!({ "title": "업무" }))).await.0, StatusCode::BAD_REQUEST, "an absent due is a null due");
        let (s, added) = add(json!("2026-08-31")).await;
        assert_eq!(s, StatusCode::CREATED, "{added}");
        let tid = added["todo"]["id"].as_str().unwrap();

        let patch = |body: Value| {
            let app = app.clone();
            async move { send(&app, "PATCH", &format!("/api/todos/{tid}"), Some(body)).await }
        };
        assert_eq!(patch(json!({ "due": null })).await, (StatusCode::BAD_REQUEST, json!("업무 날짜를 정하세요")));
        assert_eq!(patch(json!({ "due": "2026-02-28" })).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(patch(json!({ "due": "2026-04-01" })).await.0, StatusCode::NO_CONTENT);
        assert_eq!(patch(json!({ "title": "이름만" })).await.0, StatusCode::NO_CONTENT);
        assert_eq!(send(&app, "PATCH", "/api/todos/nope", Some(json!({ "due": null }))).await.0, StatusCode::NOT_FOUND);
        let (_, state) = send(&app, "GET", "/api/state", None).await;
        assert_eq!((state["todos"][0]["due"].clone(), state["todos"][0]["title"].clone()), (json!("2026-04-01"), json!("이름만")));

        let period = |body: Value| {
            let app = app.clone();
            async move { send(&app, "PATCH", &format!("/api/projects/{pid}"), Some(body)).await }
        };
        let (s, msg) = period(json!({ "start": "2026-05-01" })).await;
        assert_eq!((s, msg), (StatusCode::BAD_REQUEST, json!("기간 밖에 날짜가 있는 업무가 1개 있습니다. 먼저 그 업무의 날짜를 옮기세요")));
        assert_eq!(period(json!({ "end": "2026-02-01" })).await.0, StatusCode::BAD_REQUEST, "end before start");
        assert_eq!(period(json!({ "start": "2026-04-01", "end": "2026-12-31" })).await.0, StatusCode::NO_CONTENT);
        assert_eq!(period(json!({ "name": "새 이름" })).await.0, StatusCode::NO_CONTENT, "renaming alone still works");
        let (_, state) = send(&app, "GET", "/api/state", None).await;
        assert_eq!((state["projects"][0]["name"].clone(), state["projects"][0]["start"].clone(), state["projects"][0]["end"].clone()), (json!("새 이름"), json!("2026-04-01"), json!("2026-12-31")));
    }

    #[tokio::test]
    async fn a_project_saved_before_periods_loads_and_waits_for_one() {
        let dir = std::env::temp_dir().join(format!("ct-legacy-api-{}", crate::store::new_id()));
        legacy_store(&dir);
        let app = crate::router(dir).unwrap();
        let (s, state) = send(&app, "GET", "/api/state", None).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!((state["projects"][0]["start"].clone(), state["projects"][0]["end"].clone()), (Value::Null, Value::Null));
        let (s, msg) = send(&app, "PATCH", "/api/todos/t2", Some(json!({ "due": "2026-12-11" }))).await;
        assert_eq!((s, msg), (StatusCode::BAD_REQUEST, json!("프로젝트 기간을 먼저 정하세요")));
        let (s, _) = send(&app, "POST", "/api/projects/p1/stages/s1/todos", Some(json!({ "title": "새", "due": "2026-12-11" }))).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        let (s, _) = send(&app, "PATCH", "/api/todos/t1", Some(json!({ "title": "이름만 고침", "due": null }))).await;
        assert_eq!(s, StatusCode::NO_CONTENT, "the detail form sends the unchanged empty date along; that is no change");
        let (s, _) = send(&app, "PUT", "/api/projects/p1/place", Some(json!({ "todo_id": "t1", "stage_id": "s2", "index": 0 }))).await;
        assert_eq!(s, StatusCode::NO_CONTENT, "reordering inside the project needs no date");
        assert_eq!(send(&app, "PATCH", "/api/projects/p1", Some(json!({ "start": "2026-11-01", "end": "2026-12-31" }))).await.0, StatusCode::NO_CONTENT);
        assert_eq!(send(&app, "PATCH", "/api/todos/t2", Some(json!({ "due": "2026-12-11" }))).await.0, StatusCode::NO_CONTENT);
        assert_eq!(send(&app, "PATCH", "/api/projects/p1", Some(json!({ "end": "2026-12-10" }))).await.0, StatusCode::BAD_REQUEST, "t2 now sits after the new end");
    }
}
