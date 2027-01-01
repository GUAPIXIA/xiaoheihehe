use heybox_backend::{storage::data_directory, Backend, Command};
use serde_json::{json, Value};

#[tokio::main]
async fn main() {
    let backend = Backend::new(data_directory()).expect("backend initialization failed");

    let favs = backend
        .execute(Command::Favorites {
            offset: 0,
            width: 604,
        })
        .await
        .expect("favorites unavailable");
    let posts = favs["posts"].as_array().cloned().unwrap_or_default();
    println!(
        "favorites_check={}",
        json!({
            "count": posts.len(),
            "hasMore": favs["hasMore"],
            "nextOffset": favs["nextOffset"],
            "allMarkedFavourited": posts.iter().all(|p| p["favourited"] == true),
            "sample": posts.first().map(|p| json!({
                "id": p["id"],
                "title": p["title"],
                "author": p["author"],
                "favourited": p["favourited"],
            })).unwrap_or(Value::Null),
        })
    );

    for kind in ["all", "link", "game", "wiki_article"] {
        let hist = backend
            .execute(Command::History {
                kind: kind.into(),
                offset: 0,
                width: 604,
            })
            .await
            .expect("history unavailable");
        let items = hist["items"].as_array().cloned().unwrap_or_default();
        println!(
            "history[{kind}]={}",
            json!({
                "count": items.len(),
                "hasMore": hist["hasMore"],
                "nextOffset": hist["nextOffset"],
                "sample": items.first().cloned().unwrap_or(Value::Null),
            })
        );
    }
}
