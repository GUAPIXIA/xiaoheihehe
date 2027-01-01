// Read-only live check for HTML article body extraction on post 201501337
// ("GitHub热榜前10：开源微信客户端上榜").
use heybox_backend::{storage::data_directory, Backend, Command};
use serde_json::{json, Value};

const POST_ID: u64 = 201501337;

#[tokio::main]
async fn main() {
    let backend = Backend::new(data_directory()).expect("backend initialization failed");
    let bootstrap = backend
        .execute(Command::Bootstrap)
        .await
        .expect("bootstrap failed");
    println!("signed_in={}", !bootstrap["account"].is_null());

    match backend.execute(Command::Detail { id: POST_ID, page: 1, root_comment_id: None, comment_id: None }).await {
        Ok(detail) => {
            let post = &detail["post"];
            let body = post["body"].as_array().cloned().unwrap_or_default();
            let blocks = post["blocks"].as_array().cloned().unwrap_or_default();
            let images = post["images"].as_array().cloned().unwrap_or_default();
            let text_blocks = blocks
                .iter()
                .filter(|b| b["type"].as_str() != Some("image"))
                .count();
            let image_blocks = blocks
                .iter()
                .filter(|b| b["type"].as_str() == Some("image"))
                .count();
            let all_block_images_indexed = blocks
                .iter()
                .filter(|b| b["type"].as_str() == Some("image"))
                .all(|b| {
                    b["url"]
                        .as_str()
                        .is_some_and(|u| images.iter().any(|img| img.as_str() == Some(u)))
                });
            let ok = !body.is_empty()
                && text_blocks >= 10
                && image_blocks == 10
                && images.len() == 10
                && all_block_images_indexed;
            println!(
                "article_body_check={}",
                json!({
                    "postId": POST_ID,
                    "ok": ok,
                    "title": post["title"],
                    "kind": post["kind"],
                    "bodyCount": body.len(),
                    "blockCount": blocks.len(),
                    "textBlocks": text_blocks,
                    "imageBlocks": image_blocks,
                    "imageCount": images.len(),
                    "allBlockImagesIndexed": all_block_images_indexed,
                    "firstParagraph": body.first().and_then(Value::as_str).unwrap_or(""),
                    "lastParagraph": body.last().and_then(Value::as_str).unwrap_or(""),
                })
            );
            if !ok {
                std::process::exit(1);
            }
        }
        Err(error) => {
            println!(
                "article_body_check={}",
                json!({"postId": POST_ID, "ok": false, "code": error.code, "message": error.message})
            );
            std::process::exit(1);
        }
    }
}
