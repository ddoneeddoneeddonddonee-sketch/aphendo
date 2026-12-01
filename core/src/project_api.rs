//! Routes for projects and for a todo's checklist and comments.
use super::{internal, store, ApiResult, App};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{delete, patch, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use store::Refused;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/projects", post(create_project))
        .route("/api/projects/{id}", patch(rename_project).delete(delete_project))
        .route("/api/projects/{id}/stages", post(add_stage))
        .route("/api/projects/{id}/stages/{stage}", patch(edit_stage).delete(delete_stage))
        .route("/api/projects/{id}/stages/{stage}/todos", post(add_to_stage))
        .route("/api/projects/{id}/place", put(place))
        .route("/api/projects/{id}/todos/{todo}", delete(unlink))
        .route("/api/todos/{id}/checklist", post(add_check))
        .route("/api/todos/{id}/checklist/{item}", patch(edit_check).delete(remove_check))
        .route("/api/todos/{id}/notes", post(add_note))
        .route("/api/todos/{id}/notes/{note}", patch(edit_note).delete(delete_note))
}

/// 201 with the body, 204 without one, or the refusal as a status and its Korean text.
fn answer<T: Serialize>(created: bool, r: std::io::Result<Result<T, Refused>>) -> ApiResult {
    match r.map_err(internal)? {
        Ok(v) if created => Ok((StatusCode::CREATED, Json(v)).into_response()),
        Ok(_) => Ok(StatusCode::NO_CONTENT.into_response()),
        Err(Refused::Missing(m)) => Err((StatusCode::NOT_FOUND, m.into())),
        Err(Refused::Invalid(m)) => Err((StatusCode::BAD_REQUEST, m.into())),
        Err(Refused::Conflict(m)) => Err((StatusCode::CONFLICT, m.into())),
    }
}

#[derive(Deserialize)]
struct NewProject {
    name: String,
    #[serde(default)]
    stages: Vec<String>,
    /// Makes this todo the first task of the first stage.
    #[serde(default)]
    todo_id: Option<String>,
}

async fn create_project(State(app): State<App>, Json(p): Json<NewProject>) -> ApiResult {
    answer(true, app.store.create_project(&p.name, p.stages, p.todo_id))
}

#[derive(Deserialize)]
struct Name {
    name: String,
}

async fn rename_project(State(app): State<App>, Path(id): Path<String>, Json(p): Json<Name>) -> ApiResult {
    answer(false, app.store.rename_project(&id, &p.name))
}

async fn delete_project(State(app): State<App>, Path(id): Path<String>) -> ApiResult {
    answer(false, app.store.delete_project(&id))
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

    #[tokio::test]
    async fn a_project_is_driven_over_http_and_shows_in_state() {
        let app = crate::router(std::env::temp_dir().join(format!("ct-proj-api-{}", crate::store::new_id()))).unwrap();
        let (s, p) = send(&app, "POST", "/api/projects", Some(json!({ "name": "브릿지", "stages": ["접수", "심사"] }))).await;
        assert_eq!(s, StatusCode::CREATED, "{p}");
        let (pid, first, second) = (p["id"].as_str().unwrap(), p["stages"][0]["id"].as_str().unwrap(), p["stages"][1]["id"].as_str().unwrap());

        let (s, added) = send(&app, "POST", &format!("/api/projects/{pid}/stages/{first}/todos"), Some(json!({ "title": "심사지 작성" }))).await;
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
}
