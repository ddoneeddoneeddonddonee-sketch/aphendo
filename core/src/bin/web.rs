//! Web test mode: the same API plus the built UI (`pnpm build`) on http://127.0.0.1:47321, or on
//! `CAPTURE_TODO_PORT` so it can run beside the desktop app.
#[tokio::main]
async fn main() -> std::io::Result<()> {
    let dir = capture_core::data_dir();
    let ui = std::env::var_os("UI_DIR")
        .map(Into::into)
        .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../ui/dist"));
    let port = std::env::var("CAPTURE_TODO_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(capture_core::PORT);
    println!("data: {}", dir.display());
    println!("open http://127.0.0.1:{port}");
    capture_core::serve(dir, Some(ui), port).await
}
