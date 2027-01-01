use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}
pub fn number(v: &Value) -> u64 {
    v.as_u64().or_else(|| v.as_str()?.parse().ok()).unwrap_or(0)
}
pub fn yes(v: &Value) -> bool {
    v.as_bool().unwrap_or_else(|| number(v) != 0)
}
pub fn image_url(v: &Value) -> String {
    let s = text(v);
    if s.starts_with("https://") {
        s
    } else if s.starts_with("//") {
        format!("https:{s}")
    } else {
        String::new()
    }
}
pub fn emojis(result: &Value) -> Value {
    let mut catalog = vec![];
    let mut seen = std::collections::HashSet::new();
    for group in result["emoji_groups"].as_array().into_iter().flatten() {
        if ![1, 3].contains(&number(&group["type"])) {
            continue;
        }
        let prefix = text(&group["group_code"]);
        if prefix.is_empty()
            || !prefix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            continue;
        }
        for emoji in group["emojis"].as_array().into_iter().flatten() {
            let name = text(&emoji["code"]);
            let url = image_url(&emoji["img"]);
            if name.is_empty() || name.contains(['[', ']', '\n', '\r']) || url.is_empty() {
                continue;
            }
            let token = format!("[{prefix}_{name}]");
            if seen.insert(token.clone()) {
                catalog.push(serde_json::json!({"token":token,"name":name,"url":url,"group":prefix,"groupName":text(&group["expression_pack_name"])}));
            }
        }
    }
    serde_json::json!({"version":text(&result["emoji_version"]),"emojis":catalog})
}
fn first(v: &Value, keys: &[&str]) -> String {
    keys.iter()
        .map(|k| text(&v[*k]))
        .find(|s| !s.is_empty())
        .unwrap_or_default()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Community {
    pub id: u64,
    pub name: String,
    pub short: String,
    pub color: String,
    pub members: String,
    pub icon: String,
}
pub fn communities(v: &Value) -> Vec<Community> {
    fn walk(v: &Value, out: &mut Vec<Community>, icon_ranks: &mut Vec<u8>) {
        let id = number(&v["topic_id"]);
        let name = text(&v["name"]).trim().to_owned();
        if id != 0 && !name.is_empty() {
            // Web community lists use small_pic_url; pic_url may be a game cover.
            let small_icon = image_url(&v["small_pic_url"]);
            let icon = if small_icon.is_empty() {
                image_url(&v["pic_url"])
            } else {
                small_icon.clone()
            };
            let rank = if !small_icon.is_empty() {
                2
            } else if !icon.is_empty() {
                1
            } else {
                0
            };
            if let Some(index) = out.iter().position(|c| c.id == id) {
                // A later occurrence can supply the missing or more specific icon.
                if rank > icon_ranks[index] {
                    out[index].icon = icon;
                    icon_ranks[index] = rank;
                }
            } else {
                out.push(Community {
                    id,
                    short: name.chars().next().unwrap_or('盒').to_string(),
                    name,
                    color: "#5c6c85".into(),
                    members: "社区".into(),
                    icon,
                });
                icon_ranks.push(rank);
            }
        }
        match v {
            Value::Array(a) => {
                for child in a {
                    walk(child, out, icon_ranks);
                }
            }
            Value::Object(o) => {
                for child in o.values() {
                    if child.is_array() || child.is_object() {
                        walk(child, out, icon_ranks);
                    }
                }
            }
            _ => (),
        }
    }
    let mut result = Vec::new();
    walk(v, &mut result, &mut Vec::new());
    result
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum BodyBlock {
    Text {
        text: String,
    },
    Heading {
        level: u8,
        text: String,
    },
    Quote {
        text: String,
    },
    Image {
        url: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        caption: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    pub id: u64,
    pub user_id: String,
    pub author: String,
    pub avatar: String,
    pub avatar_url: String,
    pub color: String,
    pub time: String,
    pub title: String,
    pub excerpt: String,
    pub body: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blocks: Vec<BodyBlock>,
    pub topic_ids: Vec<u64>,
    pub topics: Vec<Community>,
    pub likes: u64,
    pub comments: u64,
    pub images: Vec<String>,
    #[serde(default)]
    pub live_photos: std::collections::BTreeMap<String, String>,
    pub level: u64,
    pub medal_url: String,
    pub medal_name: String,
    pub liked: bool,
    #[serde(default)]
    pub favourited: bool,
    pub followed: bool,
    pub created_at: u64,
    pub kind: String,
    pub video_url: String,
    pub is_cy: bool,
    #[serde(default)]
    pub ip_location: String,
}
pub fn plain_text(input: &str) -> String {
    let document = Html::parse_fragment(input);
    let selector = Selector::parse("script,style,iframe,object").unwrap();
    let blocked: std::collections::HashSet<_> = document
        .select(&selector)
        .flat_map(|e| e.descendants().map(|n| n.id()))
        .collect();
    document
        .tree
        .nodes()
        .filter(|n| !blocked.contains(&n.id()))
        .filter_map(|n| n.value().as_text())
        .map(|t| t.text.as_ref())
        .collect::<Vec<_>>()
        .join("")
}
// Unify Heybox CDN mirror hosts and thumbnail query transforms (e.g. imgheybox.max-c.com vs
// imgheybox1.max-c.com?imageMogr2/...) so HTML inline images and trailing `type: "img"`
// summary blocks deduplicate to a single entry without affecting unrelated hosts.
fn image_dedup_key(raw: &str) -> String {
    if let Ok(parsed) = url::Url::parse(raw) {
        if let Some(host) = parsed.host_str() {
            let is_heybox_img = host == "imgheybox.max-c.com"
                || host
                    .strip_prefix("imgheybox")
                    .and_then(|rest| rest.strip_suffix(".max-c.com"))
                    .is_some_and(|digits| {
                        !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())
                    });
            if is_heybox_img {
                return format!("heybox-img:{}", parsed.path());
            }
        }
    }
    raw.to_owned()
}
fn normalize_block_text(input: &str) -> String {
    let normalized = input.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.split('\n').map(str::trim).collect();
    let Some(start) = lines.iter().position(|line| !line.is_empty()) else {
        return String::new();
    };
    let end = lines.iter().rposition(|line| !line.is_empty()).unwrap();
    lines[start..=end].join("\n")
}
#[derive(Default)]
struct BodyBuilder {
    paragraphs: Vec<String>,
    blocks: Vec<BodyBlock>,
    images: Vec<String>,
    image_keys: std::collections::HashMap<String, String>,
    live_photos: std::collections::BTreeMap<String, String>,
}
impl BodyBuilder {
    fn push_text(&mut self, text: String) {
        let cleaned = normalize_block_text(&text);
        if cleaned.is_empty() {
            return;
        }
        self.paragraphs.push(cleaned.clone());
        self.blocks.push(BodyBlock::Text { text: cleaned });
    }
    fn push_heading(&mut self, level: u8, text: String) {
        let cleaned = normalize_block_text(&text);
        if cleaned.is_empty() {
            return;
        }
        self.paragraphs.push(cleaned.clone());
        self.blocks.push(BodyBlock::Heading {
            level,
            text: cleaned,
        });
    }
    fn push_quote(&mut self, text: String) {
        let cleaned = normalize_block_text(&text);
        if cleaned.is_empty() {
            return;
        }
        self.paragraphs.push(cleaned.clone());
        self.blocks.push(BodyBlock::Quote { text: cleaned });
    }
    fn push_image(&mut self, url: String, caption: String, live: String, emit_block: bool) {
        if url.is_empty() {
            return;
        }
        let key = image_dedup_key(&url);
        if let Some(existing) = self.image_keys.get(&key).cloned() {
            if !live.is_empty() {
                self.live_photos.entry(existing).or_insert(live);
            }
            return;
        }
        self.image_keys.insert(key, url.clone());
        self.images.push(url.clone());
        if !live.is_empty() {
            self.live_photos.entry(url.clone()).or_insert(live);
        }
        if emit_block {
            self.blocks.push(BodyBlock::Image {
                url,
                caption: caption.trim().to_owned(),
            });
        }
    }
}
fn html_img_info(el: scraper::ElementRef<'_>) -> Option<(String, String, String)> {
    let url = ["data-original", "src", "data-src"]
        .iter()
        .filter_map(|attr| el.value().attr(attr))
        .map(|raw| image_url(&Value::String(raw.into())))
        .find(|u| !u.is_empty())?;
    let live = ["data-live-url", "live_url", "live-url"]
        .iter()
        .filter_map(|attr| el.value().attr(attr))
        .map(|raw| image_url(&Value::String(raw.into())))
        .find(|u| !u.is_empty())
        .unwrap_or_default();
    let caption = el
        .value()
        .attr("data-description")
        .map(str::trim)
        .unwrap_or("")
        .to_owned();
    Some((url, caption, live))
}
fn is_blocked_tag(tag: &str) -> bool {
    matches!(
        tag,
        "script" | "style" | "iframe" | "object" | "noscript" | "template"
    )
}
fn has_valid_img(el: scraper::ElementRef<'_>) -> bool {
    for child in el.children() {
        if let Some(child_el) = scraper::ElementRef::wrap(child) {
            let tag = child_el.value().name().to_ascii_lowercase();
            if is_blocked_tag(&tag) {
                continue;
            }
            if tag == "img" && html_img_info(child_el).is_some() {
                return true;
            }
            if has_valid_img(child_el) {
                return true;
            }
        }
    }
    false
}
fn collect_inline_text(el: scraper::ElementRef<'_>, buf: &mut String) {
    for child in el.children() {
        match child.value() {
            scraper::Node::Text(t) => buf.push_str(&t.text),
            scraper::Node::Element(_) => {
                if let Some(child_el) = scraper::ElementRef::wrap(child) {
                    let tag = child_el.value().name().to_ascii_lowercase();
                    if is_blocked_tag(&tag) {
                        continue;
                    }
                    if tag == "br" {
                        buf.push('\n');
                    } else {
                        collect_inline_text(child_el, buf);
                    }
                }
            }
            _ => {}
        }
    }
}
fn flush_html_pending(
    pending: &mut String,
    in_quote: bool,
    list_prefix: &mut Option<String>,
    out: &mut BodyBuilder,
) {
    let raw = std::mem::take(pending);
    let cleaned = normalize_block_text(&raw);
    if cleaned.is_empty() {
        return;
    }
    let text = if let Some(prefix) = list_prefix.take() {
        format!("{prefix}{cleaned}")
    } else {
        cleaned
    };
    if in_quote {
        out.push_quote(text);
    } else {
        out.push_text(text);
    }
}
fn walk_html_element(
    el: scraper::ElementRef<'_>,
    pending: &mut String,
    in_quote: bool,
    list_prefix: &mut Option<String>,
    out: &mut BodyBuilder,
) {
    for child in el.children() {
        match child.value() {
            scraper::Node::Text(t) => pending.push_str(&t.text),
            scraper::Node::Element(_) => {
                let Some(child_el) = scraper::ElementRef::wrap(child) else {
                    continue;
                };
                let tag = child_el.value().name().to_ascii_lowercase();
                if is_blocked_tag(&tag) {
                    continue;
                }
                match tag.as_str() {
                    "br" => pending.push('\n'),
                    "img" => {
                        if let Some((url, caption, live)) = html_img_info(child_el) {
                            flush_html_pending(pending, in_quote, list_prefix, out);
                            out.push_image(url, caption, live, true);
                        }
                    }
                    "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                        flush_html_pending(pending, in_quote, list_prefix, out);
                        if !has_valid_img(child_el) {
                            let mut heading = String::new();
                            collect_inline_text(child_el, &mut heading);
                            let level = if matches!(tag.as_str(), "h1" | "h2") {
                                2
                            } else {
                                3
                            };
                            out.push_heading(level, heading);
                        } else {
                            walk_html_element(child_el, pending, in_quote, list_prefix, out);
                            flush_html_pending(pending, in_quote, list_prefix, out);
                        }
                    }
                    "blockquote" => {
                        flush_html_pending(pending, in_quote, list_prefix, out);
                        let block_start = out.blocks.len();
                        let para_start = out.paragraphs.len();
                        walk_html_element(child_el, pending, true, list_prefix, out);
                        flush_html_pending(pending, true, list_prefix, out);
                        // Collapse multi-paragraph text-only blockquotes into a single quote block.
                        if out.blocks.len() > block_start + 1
                            && out.blocks[block_start..]
                                .iter()
                                .all(|b| matches!(b, BodyBlock::Quote { .. }))
                        {
                            let joined = out.blocks[block_start..]
                                .iter()
                                .filter_map(|b| match b {
                                    BodyBlock::Quote { text } => Some(text.as_str()),
                                    _ => None,
                                })
                                .collect::<Vec<_>>()
                                .join("\n");
                            out.blocks.truncate(block_start);
                            out.paragraphs.truncate(para_start);
                            out.push_quote(joined);
                        }
                    }
                    "ul" | "ol" => {
                        flush_html_pending(pending, in_quote, list_prefix, out);
                        let ordered = tag == "ol";
                        let mut index = child_el
                            .value()
                            .attr("start")
                            .and_then(|s| s.trim().parse::<usize>().ok())
                            .unwrap_or(1);
                        for li in child_el.children() {
                            if let Some(li_el) = scraper::ElementRef::wrap(li) {
                                if li_el.value().name().eq_ignore_ascii_case("li") {
                                    let mut item_prefix = Some(if ordered {
                                        let prefix = format!("{index}. ");
                                        index += 1;
                                        prefix
                                    } else {
                                        "• ".to_owned()
                                    });
                                    walk_html_element(
                                        li_el,
                                        pending,
                                        in_quote,
                                        &mut item_prefix,
                                        out,
                                    );
                                    flush_html_pending(pending, in_quote, &mut item_prefix, out);
                                } else {
                                    walk_html_element(li_el, pending, in_quote, list_prefix, out);
                                }
                            }
                        }
                        flush_html_pending(pending, in_quote, list_prefix, out);
                    }
                    "p" | "div" | "section" | "article" | "figure" | "figcaption" | "header"
                    | "footer" | "main" | "aside" | "pre" | "table" | "thead" | "tbody"
                    | "tfoot" | "tr" | "dl" | "dt" | "dd" | "li" | "hr" => {
                        flush_html_pending(pending, in_quote, list_prefix, out);
                        walk_html_element(child_el, pending, in_quote, list_prefix, out);
                        flush_html_pending(pending, in_quote, list_prefix, out);
                    }
                    _ => {
                        walk_html_element(child_el, pending, in_quote, list_prefix, out);
                    }
                }
            }
            _ => {}
        }
    }
}
fn parse_html_into(html: &str, out: &mut BodyBuilder) {
    if html.trim().is_empty() {
        return;
    }
    let document = Html::parse_fragment(html);
    let mut pending = String::new();
    let mut list_prefix = None;
    walk_html_element(
        document.root_element(),
        &mut pending,
        false,
        &mut list_prefix,
        out,
    );
    flush_html_pending(&mut pending, false, &mut list_prefix, out);
}
fn post_body(input: &str) -> BodyBuilder {
    let mut out = BodyBuilder::default();
    let parsed = serde_json::from_str::<Value>(input).ok();
    if let Some(blocks) = parsed.as_ref().and_then(Value::as_array) {
        for block in blocks {
            match block["type"].as_str().unwrap_or("") {
                "html" => {
                    parse_html_into(&text(&block["text"]), &mut out);
                }
                "text" => {
                    let raw = text(&block["text"]);
                    let cleaned = plain_text(&raw);
                    out.push_text(cleaned);
                }
                "url" => {
                    let raw = first(block, &["text", "url"]);
                    let cleaned = plain_text(&raw);
                    out.push_text(cleaned);
                }
                "img" | "image" | "live" | "live_photo" => {
                    let image = image_url(&Value::String(first(block, &["url", "thumb", "text"])));
                    let live = image_url(&Value::String(first(
                        block,
                        &["live_url", "liveUrl", "video_url"],
                    )));
                    out.push_image(image, String::new(), live, true);
                }
                _ => {}
            }
        }
        return out;
    }
    if input.is_empty() {
        return out;
    }
    parse_html_into(input, &mut out);
    out
}
pub fn post(v: &Value) -> Option<Post> {
    let id = number(&v["linkid"]).max(number(&v["link_id"]));
    if id == 0 || number(&v["content_type"]) == 18 {
        return None;
    }
    let user = &v["user"];
    let author = first(user, &["username", "nickname", "name"]);
    let author = if author.is_empty() {
        format!("盒友 {}", first(v, &["userid", "user_id"]))
    } else {
        author
    };
    let topics = communities(&v["topics"]);
    let medal = user["medal"]
        .as_array()
        .and_then(|a| a.first())
        .cloned()
        .unwrap_or(Value::Null);
    let raw_excerpt = first(v, &["description", "summary"]);
    let raw_body = first(v, &["content", "text", "description"]);
    let mut parsed = post_body(&raw_body);
    let excerpt = if !raw_excerpt.is_empty() {
        plain_text(&raw_excerpt)
    } else {
        parsed.paragraphs.first().cloned().unwrap_or_default()
    };
    if parsed.paragraphs.is_empty() && !excerpt.is_empty() {
        parsed.push_text(excerpt.clone());
    }
    if let Some(a) = v["imgs"].as_array().or_else(|| v["thumbs"].as_array()) {
        for item in a {
            let url = if item.is_string() {
                image_url(item)
            } else {
                image_url(&Value::String(first(item, &["url", "thumb", "src"])))
            };
            if !url.is_empty() {
                let live = if item.is_object() {
                    image_url(&Value::String(first(
                        item,
                        &["live_url", "liveUrl", "video_url"],
                    )))
                } else {
                    String::new()
                };
                parsed.push_image(url, String::new(), live, false);
            }
        }
    }
    let BodyBuilder {
        paragraphs: body,
        blocks,
        images,
        live_photos,
        ..
    } = parsed;
    let time = first(v, &["formated_time", "formatted_time", "time"]);
    // Upstream bumps modify_at on every new comment/reply, so it is the latest
    // activity time rather than the publish time: a post published days ago but
    // commented on right now would otherwise be shown as "just now". Prefer
    // create_at and only fall back to modify_at for entries without one.
    let create_at = number(&v["create_at"]);
    let created_at = if create_at == 0 {
        number(&v["modify_at"])
    } else {
        create_at
    };
    Some(Post {
        id,
        user_id: {
            let id = first(v, &["userid", "user_id"]);
            if id.is_empty() {
                first(user, &["userid", "user_id"])
            } else {
                id
            }
        },
        avatar: author.chars().next().unwrap_or('盒').to_string(),
        author,
        avatar_url: image_url(&Value::String(first(user, &["avatar", "avartar"]))),
        color: "#8796aa".into(),
        time: if time.is_empty() { "".into() } else { time },
        title: plain_text(&text(&v["title"])),
        excerpt,
        body,
        blocks,
        topic_ids: topics.iter().map(|t| t.id).collect(),
        topics,
        likes: number(&v["link_award_num"]),
        comments: number(&v["comment_num"]),
        images,
        live_photos,
        level: number(&user["level_info"]["level"]),
        medal_url: image_url(&medal["img_url"]),
        medal_name: text(&medal["name"]),
        liked: yes(&v["is_award_link"]),
        favourited: yes(&v["is_favour"]),
        followed: yes(&user["is_follow"]),
        created_at,
        kind: match number(&v["link_tag"]) {
            1 => "视频",
            11 => "文章",
            27 => "图文",
            _ => "讨论",
        }
        .into(),
        video_url: image_url(&v["video_url"]),
        is_cy: yes(&v["is_cy"]),
        // Trim here: a whitespace-only location must not render a bare separator on the client.
        ip_location: first(v, &["ip_location"]).trim().to_owned(),
    })
}
pub fn posts(result: &Value) -> Vec<Post> {
    let list = result["links"]
        .as_array()
        .or_else(|| result["items"].as_array())
        .or_else(|| result["moments"].as_array());
    list.map(|list| {
        list.iter()
            .filter_map(|v| post(if v["info"].is_object() { &v["info"] } else { v }))
            .collect()
    })
    .unwrap_or_default()
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Filter {
    pub mode: String,
    pub included: Vec<u64>,
    pub excluded: Vec<u64>,
    pub unknown: bool,
}
impl Filter {
    pub fn allows(&self, p: &Post) -> bool {
        if p.topic_ids.is_empty() {
            return self.unknown && self.mode != "include";
        }
        if p.topic_ids.iter().any(|id| self.excluded.contains(id)) && self.mode == "exclude" {
            return false;
        }
        self.mode != "include" || p.topic_ids.iter().any(|id| self.included.contains(id))
    }
}
// Upstream comment images arrive in several shapes: an object array (url/thumb/src),
// a string array, or one `;`-separated string produced by the web editor.
fn collect_image_candidates(value: &Value, out: &mut Vec<(String, String)>) {
    match value {
        Value::Array(items) => {
            for item in items {
                collect_image_candidates(item, out);
            }
        }
        Value::Object(map) => {
            let picked = ["url", "thumb", "src", "img", "pic"]
                .iter()
                .find_map(|key| map.get(*key).map(text).filter(|s| !s.is_empty()));
            if let Some(found) = picked {
                let live = ["live_url", "liveUrl", "video_url"]
                    .iter()
                    .find_map(|key| map.get(*key).map(text).filter(|s| !s.is_empty()))
                    .unwrap_or_default();
                out.push((found, live));
            }
        }
        Value::String(s) => out.extend(
            s.split(';')
                .map(str::trim)
                .filter(|part| !part.is_empty())
                .map(|part| (part.to_owned(), String::new())),
        ),
        _ => (),
    }
}
fn comment_images(v: &Value) -> (Vec<String>, std::collections::BTreeMap<String, String>) {
    let mut candidates = vec![];
    collect_image_candidates(&v["imgs"], &mut candidates);
    let mut images = vec![];
    let mut live_photos = std::collections::BTreeMap::new();
    for (raw_url, raw_live) in candidates {
        let url = image_url(&Value::String(raw_url));
        if url.is_empty() {
            continue;
        }
        let live = image_url(&Value::String(raw_live));
        if !live.is_empty() {
            live_photos.entry(url.clone()).or_insert(live);
        }
        images.push(url);
    }
    if images.is_empty() {
        // Some payloads inline images in the comment HTML instead of `imgs`.
        let html = first(v, &["text", "content"]);
        if !html.is_empty() {
            let document = Html::parse_fragment(&html);
            for node in document.select(&Selector::parse("img[src]").unwrap()) {
                if let Some(src) = node.value().attr("src") {
                    let url = image_url(&Value::String(src.into()));
                    if !url.is_empty() {
                        images.push(url);
                    }
                }
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    images.retain(|url| seen.insert(url.clone()));
    (images, live_photos)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub id: u64,
    #[serde(default)]
    pub user_id: String,
    pub author: String,
    pub avatar: String,
    pub avatar_url: String,
    pub text: String,
    #[serde(default)]
    pub images: Vec<String>,
    #[serde(default)]
    pub live_photos: std::collections::BTreeMap<String, String>,
    pub likes: u64,
    #[serde(default)]
    pub supported: bool,
    pub time: String,
    pub root_id: u64,
    #[serde(default)]
    pub level: u64,
    #[serde(default)]
    pub medal_url: String,
    #[serde(default)]
    pub medal_name: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub is_author: bool,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub reply_to: String,
    #[serde(default)]
    pub reply_count: u64,
    #[serde(default)]
    pub has_more_replies: bool,
    #[serde(default)]
    pub replies: Vec<Comment>,
    #[serde(default)]
    pub ip_location: String,
}
fn comment(v: &Value, root: Option<u64>) -> Option<Comment> {
    let id = number(&v["commentid"]).max(number(&v["comment_id"]));
    if id == 0 {
        return None;
    }
    let user = &v["user"];
    let name = first(user, &["username", "nickname"]);
    let medal = user["medal"]
        .as_array()
        .and_then(|a| a.first())
        .unwrap_or(&Value::Null);
    let (images, live_photos) = comment_images(v);
    Some(Comment {
        id,
        user_id: {
            let id = first(v, &["userid", "user_id"]);
            if id.is_empty() {
                first(user, &["userid", "user_id"])
            } else {
                id
            }
        },
        avatar: name.chars().next().unwrap_or('盒').to_string(),
        author: name,
        avatar_url: image_url(&Value::String(first(user, &["avatar", "avartar"]))),
        text: plain_text(&first(v, &["text", "content"])),
        images,
        live_photos,
        likes: number(&v["up"]).max(number(&v["support_num"])),
        // The web client treats exactly is_support === 1 as "liked by me"; 2 means cancelled.
        supported: number(&v["is_support"]) == 1,
        time: first(v, &["formated_time", "formatted_time"]),
        root_id: root.unwrap_or_else(|| match number(&v["root_id"]) {
            0 => id,
            root => root,
        }),
        level: number(&user["level_info"]["level"]),
        medal_url: image_url(&medal["img_url"]),
        medal_name: text(&medal["name"]),
        // is_top marks hot comments; top_comment marks an author's pinned comment.
        pinned: yes(&v["top_comment"]),
        is_author: yes(&v["is_link_owner"]),
        created_at: number(&v["create_at"]),
        reply_to: if v["replyuser"].is_object() {
            first(&v["replyuser"], &["username", "nickname"])
        } else {
            text(&v["replyuser"])
        },
        reply_count: number(&v["child_num"]),
        has_more_replies: yes(&v["has_more"]),
        replies: vec![],
        ip_location: first(v, &["ip_location"]).trim().to_owned(),
    })
}
pub fn comments(result: &Value) -> Vec<Comment> {
    let list = result["comments"]
        .as_array()
        .or_else(|| result["floors"].as_array())
        .or_else(|| result["comment_list"].as_array());
    list.map(|a| {
        a.iter()
            .filter_map(|floor| {
                let v = if let Some(comments) = floor["comment"].as_array() {
                    // The first item is the floor's root; subsequent items preview replies.
                    comments.first()?
                } else if floor["comment"].is_object() {
                    &floor["comment"]
                } else {
                    floor
                };
                let mut normalized = comment(v, None)?;
                if let Some(items) = floor["comment"].as_array() {
                    normalized.replies = items
                        .iter()
                        .skip(1)
                        .filter_map(|v| comment(v, Some(normalized.id)))
                        .collect();
                }
                Some(normalized)
            })
            .collect()
    })
    .unwrap_or_default()
}

pub fn favorite_posts(result: &Value) -> Vec<Post> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in result["links"].as_array().into_iter().flatten() {
        if yes(&item["is_deleted"]) {
            continue;
        }
        let target = if item["link"].is_object() {
            &item["link"]
        } else {
            item
        };
        if let Some(mut p) = post(target) {
            p.favourited = true;
            if seen.insert(p.id) {
                out.push(p);
            }
        }
    }
    out
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub key: String,
    pub id: String,
    pub kind: String,
    pub timestamp: u64,
    pub title: String,
    pub image: String,
    pub extra_tag: String,
    pub link_id: Option<u64>,
    pub official_url: String,
}

fn timestamp_sec(v: &Value) -> u64 {
    number(v).max(
        v.as_f64()
            .filter(|f| f.is_finite() && *f > 0.0)
            .map(|f| f as u64)
            .unwrap_or(0),
    )
}

pub fn history_items(result: &Value) -> Vec<HistoryItem> {
    result["history_visit"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .enumerate()
                .filter_map(|(idx, item)| {
                    let kind = text(&item["type"]);
                    let content = &item["content"];
                    let ts = timestamp_sec(&item["timestamp"]);
                    let raw_id = first(item, &["id", "linkid"]);
                    let title = if kind == "game" {
                        plain_text(&first(content, &["name", "title"]))
                    } else {
                        plain_text(&first(content, &["title", "name"]))
                    };
                    if title.is_empty() && raw_id.is_empty() {
                        return None;
                    }
                    let link_id = if kind == "link" {
                        let lid = number(&content["linkid"]).max(number(&content["link_id"]));
                        (lid > 0).then_some(lid)
                    } else {
                        None
                    };
                    let official_url = if kind == "game" {
                        let appid = first(content, &["steam_appid", "appid"]);
                        if !appid.is_empty() {
                            let platform = if text(&content["game_type"]) == "pc" {
                                "pc"
                            } else {
                                "console"
                            };
                            format!("https://xiaoheihe.cn/app/topic/game/{platform}/{appid}")
                        } else {
                            String::new()
                        }
                    } else if let Some(lid) = link_id {
                        format!("https://xiaoheihe.cn/app/bbs/link/{lid}")
                    } else {
                        let raw_url = first(content, &["url", "share_url", "protocol"]);
                        if raw_url.starts_with("https://xiaoheihe.cn/")
                            || raw_url.starts_with("https://www.xiaoheihe.cn/")
                        {
                            raw_url
                        } else {
                            String::new()
                        }
                    };
                    let id = if raw_id.is_empty() {
                        format!("{ts}-{idx}")
                    } else {
                        raw_id
                    };
                    let key = format!("{kind}-{id}-{ts}");
                    Some(HistoryItem {
                        key,
                        id,
                        kind,
                        timestamp: ts,
                        title,
                        image: image_url(&content["image"]),
                        extra_tag: if text(&item["type"]) == "game" {
                            String::new()
                        } else {
                            plain_text(&text(&content["extra_tag"]))
                        },
                        link_id,
                        official_url,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn favorite_posts_skip_deleted_and_mark_favourited() {
        let raw = serde_json::json!({
            "links": [
                {"is_deleted": 1, "link": {"linkid": 10, "title": "已删", "user": {"userid": 1, "username": "甲"}}},
                {"is_deleted": 0, "link": {"linkid": 20, "title": "有效收藏", "is_favour": 0, "user": {"userid": 2, "username": "乙"}}}
            ]
        });
        let favs = favorite_posts(&raw);
        assert_eq!(favs.len(), 1);
        assert_eq!(favs[0].id, 20);
        assert!(favs[0].favourited);
    }
    #[test]
    fn history_items_normalize_links_games_and_float_timestamps() {
        let raw = serde_json::json!({
            "history_visit": [
                {"id": 201526990, "type": "link", "timestamp": 1798793070.0, "content": {"linkid": 201526990, "title": "布鲁day3", "extra_tag": "校园生活", "image": "https://img.example.com/a.jpg"}},
                {"id": 3404260, "type": "game", "timestamp": 1798700000, "content": {"steam_appid": 3404260, "game_type": "pc", "name": "亡命迪斯科", "image": "https://img.example.com/g.jpg"}}
            ]
        });
        let items = history_items(&raw);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].link_id, Some(201526990));
        assert_eq!(items[0].timestamp, 1798793070);
        assert_eq!(items[0].extra_tag, "校园生活");
        assert_eq!(items[1].link_id, None);
        assert_eq!(items[1].title, "亡命迪斯科");
        assert_eq!(items[1].official_url, "https://xiaoheihe.cn/app/topic/game/pc/3404260");
    }
    #[test]
    fn community_icons_prefer_web_logos_and_complete_duplicate_nodes() {
        let raw = serde_json::json!([
            {"topic_id":1,"name":"游戏","pic_url":"https://example.com/cover.jpg"},
            {"topic_id":2,"name":"缺图"},
            {"topic_id":3,"title":"不是社区节点","pic_url":"https://example.com/menu.png"},
            {"topic_id":1,"name":"游戏","small_pic_url":"//example.com/logo.png"},
            {"topic_id":2,"name":"缺图","pic_url":"https://example.com/second.png"},
            {"topic_id":1,"name":"游戏","pic_url":"https://example.com/other-cover.jpg"},
            {"topic_id":4,"name":"回退","small_pic_url":"javascript:invalid()","pic_url":"https://example.com/fallback.png"}
        ]);
        let list = communities(&raw);
        assert_eq!(list.iter().map(|c| c.id).collect::<Vec<_>>(), vec![1, 2, 4]);
        assert_eq!(list[0].icon, "https://example.com/logo.png");
        assert_eq!(list[1].icon, "https://example.com/second.png");
        assert_eq!(list[2].icon, "https://example.com/fallback.png");
    }
    #[test]
    fn emoji_tokens_follow_group_codes_and_ignore_stickers_and_active_urls() {
        let raw = serde_json::json!({"emoji_version":"v1","emoji_groups":[
            {"type":1,"group_code":"cube","emojis":[{"code":"哭泣","img":"https://example.com/cry.png"},{"code":"哭泣","img":"https://example.com/duplicate.png"},{"code":"错误","img":"javascript:alert(1)"}]},
            {"type":3,"group_code":"heygirl","emojis":[{"code":"无语","img":"//example.com/silent.png"}]},
            {"type":2,"group_code":"sticker","emojis":[{"code":"比心","img":"https://example.com/sticker.png"}]}
        ]});
        let result = emojis(&raw);
        assert_eq!(result["emojis"].as_array().unwrap().len(), 2);
        assert_eq!(result["emojis"][0]["token"], "[cube_哭泣]");
        assert_eq!(result["emojis"][1]["url"], "https://example.com/silent.png");
    }
    #[test]
    fn author_identity_survives_nested_user_and_moment_responses() {
        let raw = serde_json::json!({"moments":[{"linkid":42,"user":{"userid":12345,"username":"盒友"}}]});
        let normalized = posts(&raw);
        assert_eq!(normalized.len(), 1);
        assert_eq!(normalized[0].user_id, "12345");
        let normalized = comments(
            &serde_json::json!({"comments":[{"commentid":1,"user":{"userid":12345,"username":"盒友"}}]}),
        );
        assert_eq!(normalized[0].user_id, "12345");
    }
    #[test]
    fn comment_metadata_and_reply_previews_are_preserved() {
        let raw = serde_json::json!({"comments":[{"comment":[
            {"commentid":100,"top_comment":1,"is_top":1,"child_num":4,"has_more":1,"is_link_owner":1,"user":{"username":"楼主","level_info":{"level":21}}},
            {"commentid":101,"replyid":100,"replyuser":{"username":"楼主"},"user":{"username":"回复者","level_info":{"level":11}}}
        ]},{"comment":[{"commentid":200,"is_top":1,"user":{"level_info":{"level":8}}}]}]});
        let list = serde_json::to_value(comments(&raw)).unwrap();
        assert_eq!(list[0]["pinned"], true);
        assert_eq!(list[1]["pinned"], false);
        assert_eq!(list[0]["level"], 21);
        assert_eq!(list[0]["isAuthor"], true);
        assert_eq!(list[0]["replyCount"], 4);
        assert_eq!(list[0]["hasMoreReplies"], true);
        assert_eq!(list[0]["replies"][0]["id"], 101);
        assert_eq!(list[0]["replies"][0]["rootId"], 100);
        assert_eq!(list[0]["replies"][0]["replyTo"], "楼主");
    }
    #[test]
    fn detail_decodes_text_blocks_and_embedded_images() {
        let blocks = serde_json::json!([
            {"type":"text","text":"正文内容"},
            {"type":"img","url":"https://example.com/first.png","text":"图片说明"},
            {"type":"img","url":"//example.com/second.png"}
        ]);
        let p = post(&serde_json::json!({"linkid":42,"text":blocks.to_string()})).unwrap();
        assert_eq!(p.body, vec!["正文内容"]);
        assert_eq!(
            p.images,
            vec![
                "https://example.com/first.png",
                "https://example.com/second.png"
            ]
        );
    }
    #[test]
    fn detail_floor_arrays_preserve_root_comments() {
        let result = serde_json::json!({"comments":[
            {"comment":[{"commentid":100,"text":"主评论","user":{"username":"盒友"}}, {"commentid":101,"root_id":100,"text":"预览回复"}]},
            {"comment":[{"commentid":200,"text":"第二楼"}]},
            {"comment":[]}
        ]});
        let list = comments(&result);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, 100);
        assert_eq!(list[0].root_id, 100);
        assert_eq!(list[0].text, "主评论");
        assert_eq!(list[1].id, 200);
    }
    #[test]
    fn body_images_are_deduplicated_and_active_urls_are_rejected() {
        let p = post(&serde_json::json!({"linkid":42,"imgs":["https://example.com/photo.png"],"content":"<p>正文</p><img src='https://example.com/photo.png'><img src='javascript:alert(1)'><script>unsafe()</script>"})).unwrap();
        assert_eq!(p.body, vec!["正文"]);
        assert_eq!(p.images, vec!["https://example.com/photo.png"]);
        let blocks = serde_json::json!([{"type":"img","url":"javascript:alert(1)"},{"type":"text","text":"<script>unsafe()</script>"}]);
        let p = post(&serde_json::json!({"linkid":43,"text":blocks.to_string()})).unwrap();
        assert!(p.body.is_empty());
        assert!(p.images.is_empty());
    }
    #[test]
    fn normalization_and_membership() {
        let v = serde_json::json!({"linkid":12,"link_tag":11,"topics":[{"topic_id":43,"name":"CS2"},{"topic_id":7214,"name":"盒友杂谈"}],"user":{"username":"a","level_info":{"level":18},"medal":[{"img_url":"https://example.com/a.png"}]},"imgs":["javascript:evil()","https://example.com/b.png"]});
        let p = post(&v).unwrap();
        assert_eq!(p.topic_ids, vec![43, 7214]);
        assert_eq!(p.level, 18);
        assert_eq!(p.images.len(), 1);
        assert!(!Filter {
            mode: "exclude".into(),
            excluded: vec![7214],
            unknown: true,
            ..Default::default()
        }
        .allows(&p));
        assert!(Filter {
            mode: "include".into(),
            included: vec![43],
            ..Default::default()
        }
        .allows(&p));
    }
    #[test]
    fn drop_ads_and_active_markup() {
        assert!(post(&serde_json::json!({"content_type":18,"linkid":1})).is_none());
        assert_eq!(
            plain_text("<p>hello</p><script>alert(1)</script><style>x</style><b>world</b>"),
            "helloworld"
        );
    }
    #[test]
    fn unknown_is_not_an_inclusion_match() {
        let p = post(&serde_json::json!({"linkid":1})).unwrap();
        assert!(!Filter {
            mode: "include".into(),
            unknown: true,
            ..Default::default()
        }
        .allows(&p));
        assert!(Filter {
            mode: "exclude".into(),
            unknown: true,
            ..Default::default()
        }
        .allows(&p));
    }
    #[test]
    fn replies_preserve_root_identity() {
        let result = serde_json::json!({"comments":[{"commentid":200,"root_id":100,"text":"reply","user":{"username":"user"}}]});
        let normalized = comments(&result);
        assert_eq!(normalized[0].root_id, 100);
    }
    #[test]
    fn comment_images_decode_object_string_and_separator_shapes() {
        // First entry mirrors the real payload of post 194082427 commentid 977357367.
        let list = serde_json::to_value(comments(&serde_json::json!({"comments":[
            {"commentid":977357367,"user":{"username":"猫饼虾"},"text":"我这哥布林工匠还有四颗魔丸守护[cube_惊讶]",
             "imgs":[{"height":1080,"mimetype":"image/jpeg","width":1920,"thumb":"https://example.com/both.jpeg","url":"https://example.com/both.jpeg"}]},
            {"commentid":2,"user":{"username":"b"},"text":"只有缩略图","imgs":[{"height":1,"mimetype":"image/webp","thumb":"//example.com/thumb.webp"}]},
            {"commentid":3,"user":{"username":"c"},"text":"字符串数组","imgs":["https://example.com/three.png"]},
            {"commentid":4,"user":{"username":"d"},"text":"分号字符串","imgs":"//example.com/four.png; https://example.com/five.png ;"}
        ]}))).unwrap();
        assert_eq!(
            list[0]["images"],
            serde_json::json!(["https://example.com/both.jpeg"])
        );
        assert_eq!(
            list[0]["text"],
            "我这哥布林工匠还有四颗魔丸守护[cube_惊讶]"
        );
        assert_eq!(
            list[1]["images"],
            serde_json::json!(["https://example.com/thumb.webp"])
        );
        assert_eq!(
            list[2]["images"],
            serde_json::json!(["https://example.com/three.png"])
        );
        assert_eq!(
            list[3]["images"],
            serde_json::json!([
                "https://example.com/four.png",
                "https://example.com/five.png"
            ])
        );
    }
    #[test]
    fn comment_images_drop_insecure_and_duplicate_urls() {
        let list = serde_json::to_value(comments(&serde_json::json!({"comments":[{
            "commentid":10,"user":{"username":"a"},"text":"去重",
            "imgs":[{"url":"https://example.com/a.png"},{"thumb":"https://example.com/a.png"},{"src":"http://example.com/b.png"},{"url":"javascript:alert(1)"}]
        }]})))
        .unwrap();
        assert_eq!(list[0]["images"], serde_json::json!(["https://example.com/a.png"]));
    }
    #[test]
    fn comment_images_fall_back_to_inline_html_without_leaking_markup() {
        let list = serde_json::to_value(comments(&serde_json::json!({"comments":[
            {"commentid":20,"user":{"username":"a"},"text":"<p>看这个</p><img src='//example.com/inline.png'><script>unsafe()</script>"},
            {"commentid":21,"user":{"username":"b"},"text":"<img src='https://example.com/kept.png'>","imgs":[{"url":"http://example.com/rejected.png"}]}
        ]}))).unwrap();
        assert_eq!(
            list[0]["images"],
            serde_json::json!(["https://example.com/inline.png"])
        );
        assert_eq!(list[0]["text"], "看这个");
        assert_eq!(
            list[1]["images"],
            serde_json::json!(["https://example.com/kept.png"])
        );
    }
    #[test]
    fn comment_images_absent_key_yields_empty_list() {
        let list = serde_json::to_value(comments(&serde_json::json!({"comments":[
            {"commentid":30,"user":{"username":"a"},"text":"没有图"},
            {"commentid":31,"user":{"username":"b"},"text":"子评论","replyuser":{"username":"x"}}
        ]}))).unwrap();
        assert_eq!(list[0]["images"], serde_json::json!([]));
        assert_eq!(list[1]["images"], serde_json::json!([]));
        // Older cached JSON without the field must still deserialize.
        let legacy: Comment = serde_json::from_value(serde_json::json!({"id":1,"author":"a","avatar":"a","avatarUrl":"","text":"t","likes":0,"time":"","rootId":1})).unwrap();
        assert!(legacy.images.is_empty());
    }
    #[test]
    fn post_and_comment_ip_location_are_kept() {
        let plain_post = serde_json::to_value(post(&serde_json::json!({
            "linkid":194082427,"user":{"username":"盒友"},"title":"泰拉梗图","ip_location":"福建"
        })))
        .unwrap();
        assert_eq!(plain_post["ipLocation"], "福建");
        let blank_post = serde_json::to_value(post(&serde_json::json!({
            "linkid":2,"user":{"username":"盒友"},"title":"空白属地","ip_location":"  "
        })))
        .unwrap();
        assert_eq!(blank_post["ipLocation"], "");
        let list = serde_json::to_value(comments(&serde_json::json!({"comments":[
            {"commentid":977357367,"user":{"username":"猫饼虾"},"text":"主评论","ip_location":"江苏"},
            {"commentid":2,"user":{"username":"b"},"text":"子评论","replyuser":{"username":"x"},"ip_location":"内蒙古"},
            {"commentid":3,"user":{"username":"c"},"text":"无属地"},
            {"commentid":4,"user":{"username":"d"},"text":"空白属地","ip_location":" "}
        ]}))).unwrap();
        assert_eq!(list[0]["ipLocation"], "江苏");
        assert_eq!(list[1]["ipLocation"], "内蒙古");
        assert_eq!(list[2]["ipLocation"], "");
        assert_eq!(list[3]["ipLocation"], "");
        // Older cached JSON without the field must still deserialize.
        let legacy_post: Post = serde_json::from_value(serde_json::json!({"id":1,"userId":"1","author":"a","avatar":"a","avatarUrl":"","color":"","time":"","title":"t","excerpt":"","body":[],"topicIds":[],"topics":[],"likes":0,"comments":0,"images":[],"level":0,"medalUrl":"","medalName":"","liked":false,"followed":false,"createdAt":0,"kind":"讨论","videoUrl":"","isCy":false})).unwrap();
        assert!(legacy_post.ip_location.is_empty());
        let legacy_comment: Comment = serde_json::from_value(serde_json::json!({"id":1,"author":"a","avatar":"a","avatarUrl":"","text":"t","likes":0,"time":"","rootId":1})).unwrap();
        assert!(legacy_comment.ip_location.is_empty());
    }
    #[test]
    fn comment_support_flag_maps_is_support_and_stays_backward_compatible() {
        let list = serde_json::to_value(comments(&serde_json::json!({"comments":[
            {"commentid":1,"user":{"username":"a"},"text":"已赞","is_support":1},
            {"commentid":2,"user":{"username":"b"},"text":"已取消","is_support":2},
            {"commentid":3,"user":{"username":"c"},"text":"缺字段"},
            {"commentid":4,"user":{"username":"d"},"text":"零值","is_support":0},
            {"commentid":5,"user":{"username":"e"},"text":"字符串一","is_support":"1"}
        ]}))).unwrap();
        assert_eq!(list[0]["supported"], true);
        assert_eq!(list[1]["supported"], false);
        assert_eq!(list[2]["supported"], false);
        assert_eq!(list[3]["supported"], false);
        assert_eq!(list[4]["supported"], true);
        // Comments cached before the field existed still deserialize.
        let legacy: Comment = serde_json::from_value(serde_json::json!({"id":1,"author":"a","avatar":"a","avatarUrl":"","text":"t","likes":0,"time":"","rootId":1})).unwrap();
        assert!(!legacy.supported);
    }
    #[test]
    fn post_created_at_uses_publish_time_not_latest_comment() {
        // create_at (publish, 2026-11-09 11:58:30) must win even though upstream
        // moves modify_at forward with every comment (17:52:06 here).
        let published = serde_json::to_value(post(&serde_json::json!({
            "linkid":196484134,"user":{"username":"盒友"},"title":"发布时间",
            "create_at":1794196710,"modify_at":1794217926
        })))
        .unwrap();
        assert_eq!(published["createdAt"], serde_json::json!(1794196710));
        // Entries without create_at (topic/news style payloads) keep the only timestamp.
        let fallback = serde_json::to_value(post(&serde_json::json!({
            "linkid":2,"user":{"username":"盒友"},"title":"头条","modify_at":1791621763
        })))
        .unwrap();
        assert_eq!(fallback["createdAt"], serde_json::json!(1791621763));
        // String timestamps are accepted like the other numeric fields.
        let stringy = serde_json::to_value(post(&serde_json::json!({
            "linkid":3,"user":{"username":"盒友"},"title":"字符串","create_at":"1794196710"
        })))
        .unwrap();
        assert_eq!(stringy["createdAt"], serde_json::json!(1794196710));
        // No timestamp at all stays 0 so the client renders no time.
        let missing = serde_json::to_value(post(&serde_json::json!({
            "linkid":4,"user":{"username":"盒友"},"title":"无时间"
        })))
        .unwrap();
        assert_eq!(missing["createdAt"], serde_json::json!(0));
    }
    #[test]
    fn live_photo_urls_are_extracted_safely_for_posts_and_comments() {
        let blocks = serde_json::json!([
            {"type":"text","text":"实况测试"},
            {"type":"img","url":"https://imgheybox1.max-c.com/live/2026/07/27/a/thumb.jpeg","live_url":"https://imgheybox.max-c.com/live/2026/07/27/a/jpeg/video.mp4"},
            {"type":"img","url":"https://imgheybox1.max-c.com/live/2026/09/05/b.webp","live_url":"//imgheybox.max-c.com/live/2026/09/05/b/webp/video.mov"},
            {"type":"img","url":"https://imgheybox1.max-c.com/bbs/2026/09/05/static.webp"},
            {"type":"img","url":"https://imgheybox1.max-c.com/live/2026/09/05/bad.webp","live_url":"http://insecure.example/video.mp4"}
        ]);
        let p = post(&serde_json::json!({"linkid":186754739,"link_tag":27,"text":blocks.to_string()})).unwrap();
        assert_eq!(p.images.len(), 4);
        assert_eq!(
            p.live_photos.get("https://imgheybox1.max-c.com/live/2026/07/27/a/thumb.jpeg").map(String::as_str),
            Some("https://imgheybox.max-c.com/live/2026/07/27/a/jpeg/video.mp4")
        );
        assert_eq!(
            p.live_photos.get("https://imgheybox1.max-c.com/live/2026/09/05/b.webp").map(String::as_str),
            Some("https://imgheybox.max-c.com/live/2026/09/05/b/webp/video.mov")
        );
        assert!(!p.live_photos.contains_key("https://imgheybox1.max-c.com/bbs/2026/09/05/static.webp"));
        assert!(!p.live_photos.contains_key("https://imgheybox1.max-c.com/live/2026/09/05/bad.webp"));

        let list = comments(&serde_json::json!({"comments":[{"commentid":50,"user":{"username":"a"},"text":"评论实况","imgs":[
            {"url":"https://imgheybox1.max-c.com/live/c.jpeg","live_url":"https://imgheybox.max-c.com/live/c/video.mp4"},
            {"url":"https://imgheybox1.max-c.com/bbs/d.jpeg","live_url":"javascript:alert(1)"}
        ]}]}));
        assert_eq!(
            list[0].live_photos.get("https://imgheybox1.max-c.com/live/c.jpeg").map(String::as_str),
            Some("https://imgheybox.max-c.com/live/c/video.mp4")
        );
        assert!(!list[0].live_photos.contains_key("https://imgheybox1.max-c.com/bbs/d.jpeg"));

        // Older cached JSON without livePhotos still deserializes cleanly.
        let legacy_post: Post = serde_json::from_value(serde_json::json!({"id":1,"userId":"1","author":"a","avatar":"a","avatarUrl":"","color":"","time":"","title":"t","excerpt":"","body":[],"topicIds":[],"topics":[],"likes":0,"comments":0,"images":[],"level":0,"medalUrl":"","medalName":"","liked":false,"followed":false,"createdAt":0,"kind":"图文","videoUrl":"","isCy":false})).unwrap();
        assert!(legacy_post.live_photos.is_empty());
        assert!(legacy_post.blocks.is_empty());
        let legacy_comment: Comment = serde_json::from_value(serde_json::json!({"id":1,"author":"a","avatar":"a","avatarUrl":"","text":"t","likes":0,"time":"","rootId":1})).unwrap();
        assert!(legacy_comment.live_photos.is_empty());
    }
    #[test]
    fn html_article_blocks_preserve_paragraphs_order_and_deduplicate_heybox_mirrors() {
        // Mirrors real web-editor article payload (post 201501337):
        // block[0] is {"type":"html","text":"<p>...<img data-original='...'/>..."}
        // followed by summary {"type":"img","url":"https://imgheybox1.max-c.com/...?imageMogr2/..."} blocks.
        let html = concat!(
            "<p>今天的 GitHub 每日热榜前 10。</p>",
            "<p></p>",
            "<h2>【第1名】agent-sprite-forge</h2>",
            "<p><img data-description=\"效果预览\" data-original=\"https://imgheybox.max-c.com/web/bbs/2026/12/28/a/thumb.png\" data-width=\"1200\"/></p>",
            "<p>项目介绍：第一行<br/>第二行</p>",
            "<blockquote><p>引用第一句</p><p>引用第二句</p></blockquote>",
            "<ul><li>要点一</li><li>要点二</li></ul>",
            "<ol start=\"3\"><li>步骤三</li></ol>",
            "<p><img data-gameid=\"12345\"/><img src=\"javascript:alert(1)\"/><script>evil()</script></p>",
            "<p><img data-original=\"https://imgheybox.max-c.com/web/bbs/2026/12/28/b/thumb.png\"/></p>",
            "<p>结语</p>"
        );
        let raw_blocks = serde_json::json!([
            {"type": "html", "text": html},
            {"type": "img", "url": "https://imgheybox1.max-c.com/web/bbs/2026/12/28/a/thumb.png?imageMogr2/auto-orient/format/jpg/thumbnail/850x1450%3E"},
            {"type": "img", "url": "https://imgheybox1.max-c.com/web/bbs/2026/12/28/b/thumb.png?imageMogr2/auto-orient/format/jpg/thumbnail/850x1450%3E"},
            {"type": "url", "text": "https://github.com/example/repo"}
        ]);
        let p = post(&serde_json::json!({
            "linkid": 201501337,
            "link_tag": 11,
            "title": "GitHub热榜前10：开源微信客户端上榜",
            "description": "今天的 GitHub 每日热榜前 10。",
            "text": raw_blocks.to_string(),
        }))
        .unwrap();

        assert_eq!(p.kind, "文章");
        assert_eq!(
            p.images,
            vec![
                "https://imgheybox.max-c.com/web/bbs/2026/12/28/a/thumb.png",
                "https://imgheybox.max-c.com/web/bbs/2026/12/28/b/thumb.png",
            ]
        );
        assert_eq!(
            p.blocks,
            vec![
                BodyBlock::Text { text: "今天的 GitHub 每日热榜前 10。".into() },
                BodyBlock::Heading { level: 2, text: "【第1名】agent-sprite-forge".into() },
                BodyBlock::Image {
                    url: "https://imgheybox.max-c.com/web/bbs/2026/12/28/a/thumb.png".into(),
                    caption: "效果预览".into(),
                },
                BodyBlock::Text { text: "项目介绍：第一行\n第二行".into() },
                BodyBlock::Quote { text: "引用第一句\n引用第二句".into() },
                BodyBlock::Text { text: "• 要点一".into() },
                BodyBlock::Text { text: "• 要点二".into() },
                BodyBlock::Text { text: "3. 步骤三".into() },
                BodyBlock::Image {
                    url: "https://imgheybox.max-c.com/web/bbs/2026/12/28/b/thumb.png".into(),
                    caption: String::new(),
                },
                BodyBlock::Text { text: "结语".into() },
                BodyBlock::Text { text: "https://github.com/example/repo".into() },
            ]
        );
        assert_eq!(p.body.len(), 9);
        assert_eq!(p.body[0], "今天的 GitHub 每日热榜前 10。");
        assert_eq!(p.body[2], "项目介绍：第一行\n第二行");
        assert_eq!(p.body[3], "引用第一句\n引用第二句");
        assert_eq!(p.body[8], "https://github.com/example/repo");
    }
    #[test]
    fn excerpt_does_not_leak_raw_json_block_arrays() {
        let blocks = serde_json::json!([
            {"type": "text", "text": ""},
            {"type": "img", "text": "/storage/emulated/0/local.jpeg", "url": "https://imgheybox1.max-c.com/bbs/a/thumb.jpeg"}
        ]);
        let p = post(&serde_json::json!({
            "linkid": 194082427,
            "link_tag": 27,
            "title": "泰拉梗图",
            "text": blocks.to_string(),
        }))
        .unwrap();
        assert!(p.excerpt.is_empty());
        assert!(p.body.is_empty());
        assert_eq!(p.images.len(), 1);
    }
}
