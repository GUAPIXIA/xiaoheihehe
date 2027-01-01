use heybox_backend::{storage::data_directory, Backend, Command};
use serde_json::{json, Value};

#[tokio::main]
async fn main() {
    let backend = Backend::new(data_directory()).expect("backend initialization failed");

    let conv = backend
        .execute(Command::MessageConversations)
        .await
        .expect("message conversations unavailable");
    let list = conv["conversations"].as_array().cloned().unwrap_or_default();
    let tabs = conv["interactiveTabs"].as_array().cloned().unwrap_or_default();
    println!(
        "conversations_check={}",
        json!({
            "count": list.len(),
            "tabs": tabs,
            "entries": list.iter().map(|c| json!({
                "entry": c["entry"],
                "subEntry": c["subEntry"],
                "id": c["id"],
                "title": c["title"],
                "hasAvatar": c["avatarUrl"].as_str().is_some_and(|s| !s.is_empty()),
                "hasDarkAvatar": c["avatarDarkUrl"].as_str().is_some_and(|s| !s.is_empty()),
                "timestamp": c["timestamp"],
                "unread": c["unread"],
            })).collect::<Vec<_>>()
        })
    );

    for tab in ["comment", "award", "follow", "at"] {
        match backend
            .execute(Command::MessageInteractive {
                tab: tab.into(),
                offset: 0,
            })
            .await
        {
            Ok(res) => {
                let items = res["items"].as_array().cloned().unwrap_or_default();
                let sample = items.first().cloned().unwrap_or(Value::Null);
                println!(
                    "interactive[{tab}]={}",
                    json!({
                        "count": items.len(),
                        "hasMore": res["hasMore"],
                        "sample": sample
                    })
                );
            }
            Err(e) => println!("interactive[{tab}]_err={:?}", e),
        }
    }

    match backend
        .execute(Command::MessageNotify {
            sub_entry: "official_msg".into(),
            offset: 0,
            lastval: String::new(),
        })
        .await
    {
        Ok(res) => {
            let items = res["items"].as_array().cloned().unwrap_or_default();
            println!(
                "notify[official_msg]={}",
                json!({
                    "title": res["title"],
                    "count": items.len(),
                    "hasMore": res["hasMore"],
                    "sample": items.first().cloned().unwrap_or(Value::Null)
                })
            );
        }
        Err(e) => println!("notify_err={:?}", e),
    }

    match backend
        .execute(Command::MessageStrangers { offset: 0 })
        .await
    {
        Ok(res) => {
            let items = res["items"].as_array().cloned().unwrap_or_default();
            println!(
                "strangers={}",
                json!({
                    "count": items.len(),
                    "hasMore": res["hasMore"],
                    "sample": items.first().cloned().unwrap_or(Value::Null)
                })
            );
        }
        Err(e) => println!("strangers_err={:?}", e),
    }

    match backend
        .execute(Command::MessageDiscounts {
            offset: 0,
            last_timestamp: String::new(),
        })
        .await
    {
        Ok(res) => {
            let items = res["items"].as_array().cloned().unwrap_or_default();
            println!(
                "discounts={}",
                json!({
                    "count": items.len(),
                    "hasMore": res["hasMore"],
                    "sample": items.first().cloned().unwrap_or(Value::Null)
                })
            );
        }
        Err(e) => println!("discounts_err={:?}", e),
    }

    if let Some(chat_conv) = list.iter().find(|c| c["entry"] == "message") {
        let uid = chat_conv["id"].as_str().unwrap_or_default().to_owned();
        if !uid.is_empty() {
            match backend
                .execute(Command::MessageChat {
                    to_user_id: uid.clone(),
                    offset: 0,
                    seq: String::new(),
                })
                .await
            {
                Ok(res) => {
                    let items = res["items"].as_array().cloned().unwrap_or_default();
                    println!(
                        "chat[{uid}]={}",
                        json!({
                            "sender": res["sender"],
                            "recipient": res["recipient"],
                            "count": items.len(),
                            "hasMore": res["hasMore"],
                            "sample": items.first().cloned().unwrap_or(Value::Null)
                        })
                    );
                }
                Err(e) => println!("chat_err={:?}", e),
            }
        }
    }
}
