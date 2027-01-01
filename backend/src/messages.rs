use crate::model::{image_url, number, plain_text, text, yes};
use serde::Serialize;
use serde_json::Value;

const AGGREGATED_LIKE_AVATAR: &str =
    "https://imgheybox.max-c.com/dev/bbs/2024/12/06/a96f8e907512ab6ac557ffd03e06c4aa.png";

fn timestamp_sec(v: &Value) -> u64 {
    number(v).max(
        v.as_f64()
            .filter(|f| f.is_finite() && *f > 0.0)
            .map(|f| f as u64)
            .unwrap_or(0),
    )
}

fn first(v: &Value, keys: &[&str]) -> String {
    keys.iter()
        .map(|k| text(&v[*k]))
        .find(|s| !s.is_empty())
        .unwrap_or_default()
}

pub fn parse_avatar(user: &Value) -> (String, String) {
    let raw = first(user, &["avatar", "avartar"]);
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (String::new(), String::new());
    }
    if trimmed.starts_with('{') {
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            let light = image_url(&parsed["light"]);
            let dark = image_url(&parsed["dark"]);
            if !light.is_empty() || !dark.is_empty() {
                let primary = if light.is_empty() {
                    dark.clone()
                } else {
                    light
                };
                return (primary, dark);
            }
        }
    }
    (image_url(&Value::String(trimmed.to_owned())), String::new())
}

pub fn parse_protocol(protocol: &str) -> (Option<u64>, String) {
    let trimmed = protocol.trim();
    if trimmed.is_empty() {
        return (None, String::new());
    }
    let mut link_id: Option<u64> = None;
    let mut official_url = String::new();

    if let Ok(parsed) = url::Url::parse(trimmed) {
        if parsed.scheme() == "https" {
            if let Some(host) = parsed.host_str() {
                if matches!(host, "xiaoheihe.cn" | "www.xiaoheihe.cn" | "chat.xiaoheihe.cn") {
                    official_url = parsed.to_string();
                }
            }
        }
        for (k, v) in parsed.query_pairs() {
            if matches!(k.as_ref(), "linkid" | "link_id") {
                if let Ok(id) = v.parse::<u64>() {
                    if id > 0 {
                        link_id = Some(id);
                        break;
                    }
                }
            }
        }
        if link_id.is_none() {
            let segments: Vec<&str> = parsed.path_segments().map(|s| s.collect()).unwrap_or_default();
            for win in segments.windows(2) {
                if win[0] == "link" {
                    if let Ok(id) = win[1].parse::<u64>() {
                        if id > 0 {
                            link_id = Some(id);
                            break;
                        }
                    }
                }
            }
        }
    }

    if official_url.is_empty() {
        if let Some(id) = link_id {
            official_url = format!("https://xiaoheihe.cn/app/bbs/link/{id}");
        }
    }

    (link_id, official_url)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveTab {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageConversation {
    pub key: String,
    pub id: String,
    pub entry: String,
    pub sub_entry: String,
    pub user_id: String,
    pub title: String,
    pub preview: String,
    pub avatar_url: String,
    pub avatar_dark_url: String,
    pub timestamp: u64,
    pub is_top: bool,
    pub unread: u64,
}

pub fn conversations(result: &Value) -> (Vec<MessageConversation>, Vec<InteractiveTab>) {
    let mut tabs = Vec::new();
    for item in result["header"].as_array().into_iter().flatten() {
        let entry = text(&item["entry"]);
        if matches!(entry.as_str(), "comment" | "award" | "follow" | "at") {
            let label = first(&item["user_a"], &["username", "nickname"]);
            if !label.is_empty() {
                tabs.push(InteractiveTab { id: entry, label });
            }
        }
    }
    if tabs.is_empty() {
        tabs = vec![
            InteractiveTab {
                id: "comment".into(),
                label: "所有评论".into(),
            },
            InteractiveTab {
                id: "award".into(),
                label: "赞".into(),
            },
            InteractiveTab {
                id: "follow".into(),
                label: "关注".into(),
            },
            InteractiveTab {
                id: "at".into(),
                label: "@我的".into(),
            },
        ];
    }

    let list = result["messages"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|item| conversation_from_value(item, false))
                .collect()
        })
        .unwrap_or_default();

    (list, tabs)
}

pub fn strangers(result: &Value) -> Vec<MessageConversation> {
    result["list"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .map(|item| conversation_from_value(item, true))
                .collect()
        })
        .unwrap_or_default()
}

fn conversation_from_value(item: &Value, is_stranger: bool) -> MessageConversation {
    let user = &item["user_a"];
    let (avatar_url, avatar_dark_url) = parse_avatar(user);
    let user_id = first(user, &["userid", "user_id"]);
    let raw_id = first(item, &["message_id", "id"]);
    let id = if is_stranger && !user_id.is_empty() {
        user_id.clone()
    } else if !raw_id.is_empty() {
        raw_id
    } else {
        user_id.clone()
    };
    let entry = if is_stranger {
        "message".to_owned()
    } else {
        text(&item["entry"])
    };
    let sub_entry = text(&item["sub_entry"]);
    let title = first(user, &["username", "nickname"]);
    let key = format!("{entry}:{sub_entry}:{id}:{title}");
    MessageConversation {
        key,
        id,
        entry,
        sub_entry,
        user_id,
        title,
        preview: plain_text(&text(&item["text"])),
        avatar_url,
        avatar_dark_url,
        timestamp: timestamp_sec(&item["timestamp"]),
        is_top: yes(&item["is_top"]),
        unread: number(&item["unread_count"])
            .max(number(&item["unread"]))
            .max(number(&item["num"])),
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveMessage {
    pub id: String,
    pub message_type: u64,
    pub timestamp: u64,
    pub user_id: String,
    pub username: String,
    pub avatar_url: String,
    pub text: String,
    pub reply_to_user: String,
    pub reply_to_text: String,
    pub link_id: u64,
    pub link_img: String,
    pub link_user: String,
    pub link_title: String,
    pub link_desc: String,
    pub root_comment_id: u64,
    pub comment_id: u64,
}

pub fn interactive_messages(result: &Value, tab: &str) -> Vec<InteractiveMessage> {
    result["messages"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .enumerate()
                .map(|(idx, item)| {
                    let user_a = &item["user_a"];
                    let user_b = &item["user_b"];
                    let user_as = item["user_as"].as_array();
                    let (user_id, username, avatar_url) = match user_as {
                        Some(list) if !list.is_empty() => {
                            let names: Vec<String> = list
                                .iter()
                                .map(|u| first(u, &["username", "nickname"]))
                                .filter(|s| !s.is_empty())
                                .collect();
                            let formatted = if names.len() <= 1 {
                                names.first().cloned().unwrap_or_default()
                            } else {
                                format!("{}等{}人", names.join("、"), list.len())
                            };
                            let first_uid = list
                                .first()
                                .map(|u| first(u, &["userid", "user_id"]))
                                .unwrap_or_default();
                            (first_uid, formatted, AGGREGATED_LIKE_AVATAR.to_owned())
                        }
                        _ => {
                            let (av, _) = parse_avatar(user_a);
                            (
                                first(user_a, &["userid", "user_id"]),
                                first(user_a, &["username", "nickname"]),
                                av,
                            )
                        }
                    };
                    let id = first(item, &["message_id", "id"]);
                    let id = if id.is_empty() {
                        format!("{}-{idx}", number(&item["timestamp"]))
                    } else {
                        id
                    };
                    let link_user = if matches!(tab, "award" | "at") {
                        let b_name = first(user_b, &["username", "nickname"]);
                        if b_name.is_empty() {
                            text(&item["link_user"])
                        } else {
                            b_name
                        }
                    } else {
                        text(&item["link_user"])
                    };
                    let body_text = if tab == "follow" {
                        plain_text(&text(&item["text"]))
                    } else {
                        plain_text(&first(item, &["comment_a_text", "text"]))
                    };
                    let comment_id = number(&item["comment_id"])
                        .max(number(&item["comment_a_id"]))
                        .max(number(&item["root_comment_id"]));
                    InteractiveMessage {
                        id,
                        message_type: number(&item["message_type"]),
                        timestamp: timestamp_sec(&item["timestamp"]),
                        user_id,
                        username,
                        avatar_url,
                        text: body_text,
                        reply_to_user: first(user_b, &["username", "nickname"]),
                        reply_to_text: plain_text(&text(&item["comment_b_text"])),
                        link_id: number(&item["linkid"]).max(number(&item["link_id"])),
                        link_img: image_url(&item["link_img"]),
                        link_user,
                        link_title: plain_text(&text(&item["link_title"])),
                        link_desc: plain_text(&text(&item["link_desc"])),
                        root_comment_id: number(&item["root_comment_id"]),
                        comment_id,
                    }
                })
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifyMessage {
    pub id: String,
    pub timestamp: u64,
    pub sender_name: String,
    pub sender_avatar: String,
    pub title: String,
    pub text: String,
    pub thumb: String,
    pub large_thumb: bool,
    pub link_id: Option<u64>,
    pub official_url: String,
}

pub fn notify_messages(result: &Value, sub_entry: &str) -> (String, Vec<NotifyMessage>, String) {
    let title = if sub_entry == "mall_dvp_sum" {
        "开发者动态".to_owned()
    } else {
        let name = text(&result["entry_info"]["name"]);
        if name.is_empty() {
            "官方消息".to_owned()
        } else {
            name
        }
    };
    let items: Vec<NotifyMessage> = result["messages"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .enumerate()
                .map(|(idx, item)| {
                    let ts = timestamp_sec(&item["timestamp"]);
                    let item_title = plain_text(&text(&item["title"]));
                    let protocol = text(&item["protocol"]);
                    let (link_id, official_url) = parse_protocol(&protocol);
                    NotifyMessage {
                        id: format!("{ts}-{idx}-{item_title}"),
                        timestamp: ts,
                        sender_name: text(&item["sender_name"]),
                        sender_avatar: image_url(&item["sender_avatar"]),
                        title: item_title,
                        text: plain_text(&text(&item["text"])),
                        thumb: image_url(&item["thumb"]),
                        large_thumb: number(&item["thumb_size"]) == 2,
                        link_id,
                        official_url,
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let lastval = items
        .last()
        .filter(|m| m.timestamp > 0)
        .map(|m| m.timestamp.to_string())
        .unwrap_or_default();
    (title, items, lastval)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatPeer {
    pub id: String,
    pub name: String,
    pub avatar_url: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub seq: String,
    pub sender_id: String,
    pub msg_type: u64,
    pub content: String,
    pub image_url: String,
    pub timestamp: u64,
    pub link_id: Option<u64>,
    pub link_title: String,
    pub link_img: String,
}

fn chat_peer(v: &Value) -> Option<ChatPeer> {
    if !v.is_object() {
        return None;
    }
    let id = first(v, &["user_id", "userid"]);
    let name = first(v, &["nickname", "username"]);
    let (avatar_url, _) = parse_avatar(v);
    if id.is_empty() && name.is_empty() {
        return None;
    }
    Some(ChatPeer {
        id,
        name,
        avatar_url,
    })
}

pub fn chat_messages(
    result: &Value,
) -> (Option<ChatPeer>, Option<ChatPeer>, Vec<ChatMessage>, String) {
    let sender = chat_peer(&result["sender_info"]);
    let recipient = chat_peer(&result["recipient_info"]);
    let items: Vec<ChatMessage> = result["list"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|item| {
                    let img = {
                        let direct = image_url(&item["img"]);
                        if !direct.is_empty() {
                            direct
                        } else {
                            let u = image_url(&item["img_info"]["url"]);
                            if !u.is_empty() {
                                u
                            } else {
                                image_url(&item["img_info"]["original_url"])
                            }
                        }
                    };
                    let mut link_id = None;
                    let mut link_title = String::new();
                    let mut link_img = String::new();
                    // Check if a shared-post payload is attached in extra / link / card / protocol.
                    for candidate in [&item["link"], &item["extra"], &item["card"], item] {
                        if link_id.is_none() {
                            let id = number(&candidate["linkid"]).max(number(&candidate["link_id"]));
                            if id > 0 {
                                link_id = Some(id);
                            } else {
                                let proto = text(&candidate["protocol"]);
                                if !proto.is_empty() {
                                    link_id = parse_protocol(&proto).0;
                                }
                            }
                        }
                        if link_title.is_empty() {
                            link_title = plain_text(&first(candidate, &["link_title", "title"]));
                        }
                        if link_img.is_empty() {
                            link_img = image_url(&Value::String(first(
                                candidate,
                                &["link_img", "thumb", "pic_url"],
                            )));
                        }
                    }
                    ChatMessage {
                        seq: first(item, &["seq", "msg_id", "id"]),
                        sender_id: first(item, &["sender_id", "userid"]),
                        msg_type: number(&item["msg_type"]),
                        content: plain_text(&first(item, &["content", "text"])),
                        image_url: img,
                        timestamp: timestamp_sec(&item["timestamp"])
                            .max(timestamp_sec(&item["create_at"])),
                        link_id,
                        link_title,
                        link_img,
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let next_seq = items.last().map(|m| m.seq.clone()).unwrap_or_default();
    (sender, recipient, items, next_seq)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscountGame {
    pub app_id: String,
    pub game_type: String,
    pub name: String,
    pub image: String,
    pub expired: bool,
    pub is_free: bool,
    pub current_price: String,
    pub original_price: String,
    pub discount: String,
    pub discount_desc: String,
    pub deadline: String,
    pub official_url: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscountGroup {
    pub id: String,
    pub timestamp: u64,
    pub datetime: String,
    pub platform: String,
    pub platform_icon: String,
    pub description: String,
    pub max_discount: String,
    pub games: Vec<DiscountGame>,
}

fn discount_badge(v: &Value) -> String {
    if yes(&v["super_lowest"]) {
        "超史低".into()
    } else if yes(&v["new_lowest"]) {
        "新史低".into()
    } else if yes(&v["is_lowest"]) {
        "史低".into()
    } else {
        String::new()
    }
}

fn parse_discount_game(g: &Value, group_max_discount: &str) -> DiscountGame {
    let app_id = first(g, &["steam_appid", "appid"]);
    let game_type = text(&g["game_type"]);
    let platform_seg = if game_type == "pc" { "pc" } else { "console" };
    let official_url = if !app_id.is_empty() {
        format!("https://xiaoheihe.cn/app/topic/game/{platform_seg}/{app_id}")
    } else {
        String::new()
    };

    let mut current_price = String::new();
    let mut original_price = String::new();
    let mut discount = String::new();
    let mut discount_desc = String::new();
    let mut deadline = String::new();
    let mut is_free = yes(&g["is_free"]);

    let price = if g["price"].is_object() {
        Some(&g["price"])
    } else {
        g["platform_infos"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|p| p["price"].is_object().then_some(&p["price"]))
    };

    if let Some(p) = price {
        current_price = text(&p["current"]);
        if current_price == "0" || yes(&p["is_free"]) {
            is_free = true;
        }
        let d = number(&p["discount"]);
        if d > 0 {
            discount = format!("-{d}%");
            original_price = text(&p["initial"]);
        } else if let Some(df) = p["discount"].as_f64() {
            if df > 0.0 && df <= 1.0 {
                discount = format!("-{:.0}%", df * 100.0);
                original_price = text(&p["initial"]);
            } else if df > 1.0 {
                discount = format!("-{:.0}%", df);
                original_price = text(&p["initial"]);
            }
        }
        discount_desc = discount_badge(p);
        deadline = plain_text(&text(&p["deadline_date"]));
    } else if g["heybox_price"].is_object() {
        let hp = &g["heybox_price"];
        let cost = number(&hp["cost_coin"]);
        let orig = number(&hp["original_coin"]);
        if cost == 0 {
            is_free = true;
        } else {
            current_price = ((cost + 500) / 1000).to_string();
        }
        if orig > cost {
            original_price = (orig / 1000).to_string();
        }
        if let Some(df) = hp["discount"].as_f64() {
            if df > 0.0 && df <= 1.0 {
                discount = format!("-{:.0}%", df * 100.0);
            } else if df > 1.0 {
                discount = format!("-{:.0}%", df);
            }
        }
        discount_desc = discount_badge(hp);
    }

    DiscountGame {
        app_id,
        game_type,
        name: plain_text(&text(&g["name"])),
        image: image_url(&g["image"]),
        expired: group_max_discount != "0" && number(&g["is_expired"]) == 1,
        is_free,
        current_price,
        original_price,
        discount,
        discount_desc,
        deadline,
        official_url,
    }
}

pub fn discount_messages(result: &Value) -> (Vec<DiscountGroup>, String) {
    let groups = result["msg_list"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .enumerate()
                .map(|(idx, item)| {
                    let ts = timestamp_sec(&item["timestamp"]);
                    let platform = text(&item["platform"]);
                    let max_discount = text(&item["max_discount"]);
                    let games = item["game_list"]
                        .as_array()
                        .map(|gl| {
                            gl.iter()
                                .map(|g| parse_discount_game(g, &max_discount))
                                .collect()
                        })
                        .unwrap_or_default();
                    DiscountGroup {
                        id: format!("{ts}-{platform}-{idx}"),
                        timestamp: ts,
                        datetime: text(&item["datetime"]),
                        platform,
                        platform_icon: image_url(&item["platform_icon"]),
                        description: plain_text(&text(&item["description"])),
                        max_discount,
                        games,
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let last_timestamp = text(&result["last_timestamp"]);
    (groups, last_timestamp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn avatar_parses_plain_url_avartar_typo_and_theme_json() {
        assert_eq!(
            parse_avatar(&json!({"avartar":"https://img.example.com/a.png"})),
            ("https://img.example.com/a.png".into(), String::new())
        );
        assert_eq!(
            parse_avatar(&json!({"avatar":"{\"light\":\"https://a.com/l.png\",\"dark\":\"https://a.com/d.png\"}"})),
            ("https://a.com/l.png".into(), "https://a.com/d.png".into())
        );
        assert_eq!(
            parse_avatar(&json!({"avatar":"javascript:alert(1)"})),
            (String::new(), String::new())
        );
    }

    #[test]
    fn protocol_extracts_post_id_and_filters_unsafe_urls() {
        assert_eq!(
            parse_protocol("heybox://bbs/link/123456"),
            (
                Some(123456),
                "https://xiaoheihe.cn/app/bbs/link/123456".into()
            )
        );
        assert_eq!(
            parse_protocol("https://xiaoheihe.cn/app/bbs/link/998877?from=notify"),
            (
                Some(998877),
                "https://xiaoheihe.cn/app/bbs/link/998877?from=notify".into()
            )
        );
        assert_eq!(
            parse_protocol("https://evil.example.com/phish"),
            (None, String::new())
        );
    }

    #[test]
    fn conversations_and_interactive_messages_normalize_expected_fields() {
        let raw = json!({
            "header": [
                {"entry": "comment", "user_a": {"username": "所有评论"}},
                {"entry": "award", "user_a": {"username": "赞"}}
            ],
            "messages": [
                {
                    "message_id": 100,
                    "entry": "official_msg_v2",
                    "sub_entry": "official_msg",
                    "is_top": 1,
                    "text": "《影之刃零》荣获年度最佳国产游戏",
                    "timestamp": 1700000000,
                    "user_a": {"username": "官方消息", "avartar": "{\"light\":\"https://a.com/l.png\",\"dark\":\"https://a.com/d.png\"}"}
                }
            ]
        });
        let (list, tabs) = conversations(&raw);
        assert_eq!(tabs.len(), 2);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "官方消息");
        assert_eq!(list[0].avatar_url, "https://a.com/l.png");
        assert_eq!(list[0].avatar_dark_url, "https://a.com/d.png");

        let inter = interactive_messages(
            &json!({
                "messages": [{
                    "message_id": 42,
                    "message_type": 1,
                    "timestamp": 1700000001.0,
                    "user_a": {"userid": 99, "username": "玩家A", "avartar": "https://a.com/u.png"},
                    "user_b": {"userid": 88, "username": "作者B"},
                    "comment_a_text": "说得对",
                    "comment_b_text": "原评论",
                    "linkid": 777,
                    "link_img": "https://a.com/p.jpg",
                    "link_user": "作者B",
                    "link_desc": "帖子摘要",
                    "root_comment_id": 500,
                    "comment_id": 501
                }]
            }),
            "comment",
        );
        assert_eq!(inter.len(), 1);
        assert_eq!(inter[0].link_id, 777);
        assert_eq!(inter[0].timestamp, 1700000001);
        assert_eq!(inter[0].reply_to_user, "作者B");
        assert_eq!(inter[0].reply_to_text, "原评论");
    }
}
