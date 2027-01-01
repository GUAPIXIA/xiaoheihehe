// Read-only live check for Live Photo extraction on real Xiaoheihe posts.
// Verifies both Android-style MP4 (post 186754739) and iOS-style mixed MOV (post 189959786).
use heybox_backend::{storage::data_directory, Backend, Command};
use serde_json::{json, Value};

#[tokio::main]
async fn main() {
    let backend = Backend::new(data_directory()).expect("backend initialization failed");
    let bootstrap = backend
        .execute(Command::Bootstrap)
        .await
        .expect("bootstrap failed");
    let signed_in = !bootstrap["account"].is_null();
    println!("signed_in={signed_in}");

    let mut failures = 0usize;
    for (post_id, min_live) in [(186754739u64, 1usize), (189959786u64, 2usize)] {
        match backend.execute(Command::Detail { id: post_id, page: 1, root_comment_id: None, comment_id: None }).await {
            Ok(detail) => {
                let images = detail["post"]["images"]
                    .as_array()
                    .map(Vec::len)
                    .unwrap_or(0);
                let live_map = detail["post"]["livePhotos"].as_object();
                let live_count = live_map.map(|m| m.len()).unwrap_or(0);
                let all_https = live_map
                    .map(|m| {
                        m.values()
                            .filter_map(Value::as_str)
                            .all(|u| u.starts_with("https://"))
                    })
                    .unwrap_or(false);
                let ok = live_count >= min_live && all_https;
                if !ok {
                    failures += 1;
                }
                println!(
                    "live_photo_check={}",
                    json!({
                        "postId": post_id,
                        "ok": ok,
                        "images": images,
                        "liveCount": live_count,
                        "allHttps": all_https,
                        "sample": live_map.and_then(|m| m.values().next()).cloned().unwrap_or(Value::Null),
                    })
                );
            }
            Err(error) => {
                failures += 1;
                println!(
                    "live_photo_check={}",
                    json!({"postId": post_id, "ok": false, "code": error.code, "message": error.message})
                );
            }
        }
    }
    if failures > 0 {
        std::process::exit(1);
    }
}
