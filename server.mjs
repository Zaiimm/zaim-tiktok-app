import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const api = "https://open.tiktokapis.com/v2";
const sessions = new Map();
const oauthStates = new Map();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 512 * 1024 * 1024, files: 1 } });

function requireConfig() {
  const missing = ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "TIKTOK_REDIRECT_URI", "SESSION_SECRET"].filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`Server setup incomplete. Missing: ${missing.join(", ")}`);
}

function cookieOptions(maxAge = 30 * 24 * 60 * 60 * 1000) {
  return `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(maxAge / 1000)}`;
}

function sign(value) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update(value).digest("base64url");
}

function setSessionCookie(res, sid) {
  res.setHeader("Set-Cookie", `zaim_session=${sid}.${sign(sid)}; ${cookieOptions()}`);
}

function getSession(req) {
  const raw = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith("zaim_session="))?.slice("zaim_session=".length);
  if (!raw) return undefined;
  const [sid, signature] = raw.split(".");
  if (!sid || !signature) return undefined;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(sign(sid));
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return undefined;
  return { sid, data: sessions.get(sid) };
}

function requireSession(req, res, next) {
  const session = getSession(req);
  if (!session?.data?.accessToken) return res.status(401).json({ error: "Connect your TikTok account first." });
  req.tiktok = session.data;
  req.sid = session.sid;
  next();
}

async function tiktok(pathname, token, { method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${api}${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...headers, ...(body ? { "Content-Type": "application/json; charset=UTF-8" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || (result?.error?.code && result.error.code !== "ok")) {
    const error = new Error(result?.error?.message || `TikTok returned HTTP ${response.status}`);
    error.statusCode = 502;
    throw error;
  }
  return result;
}

app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use(express.static(path.join(root, "public"), { etag: true, maxAge: "1h" }));
app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/auth/tiktok", (_req, res, next) => {
  try {
    requireConfig();
    const state = crypto.randomBytes(32).toString("base64url");
    oauthStates.set(state, Date.now() + 10 * 60 * 1000);
    const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
    url.search = new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, response_type: "code", scope: "user.info.basic,video.list,video.publish", redirect_uri: process.env.TIKTOK_REDIRECT_URI, state }).toString();
    res.redirect(url.toString());
  } catch (error) { next(error); }
});

app.get(["/auth/callback", "/auth/tiktok/callback"], async (req, res, next) => {
  try {
    requireConfig();
    const { code, state, error, error_description: errorDescription } = req.query;
    if (error) return res.redirect(`/?error=${encodeURIComponent(errorDescription || error)}`);
    const expiry = oauthStates.get(String(state));
    oauthStates.delete(String(state));
    if (!expiry || expiry < Date.now() || typeof code !== "string") return res.status(400).send("TikTok sign-in expired or state did not match. Return to ZAIM and try again.");

    const response = await fetch(`${api}/oauth/token/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: process.env.TIKTOK_REDIRECT_URI }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) return res.status(502).send("TikTok authorization could not be completed. Check the app credentials and registered redirect URI, then try again.");

    const sid = crypto.randomBytes(32).toString("base64url");
    sessions.set(sid, { accessToken: result.access_token, refreshToken: result.refresh_token, expiresAt: Date.now() + Number(result.expires_in || 86400) * 1000, openId: result.open_id });
    setSessionCookie(res, sid);
    res.redirect("/?connected=1");
  } catch (error) { next(error); }
});

app.get("/api/account", requireSession, async (req, res, next) => {
  try {
    const [profile, creator] = await Promise.all([
      tiktok("/user/info/?fields=open_id,avatar_url,display_name", req.tiktok.accessToken),
      tiktok("/post/publish/creator_info/query/", req.tiktok.accessToken, { method: "POST", body: {} }),
    ]);
    res.json({ connected: true, profile: profile.data || {}, creator: creator.data || {} });
  } catch (error) { next(error); }
});

app.post("/api/videos", requireSession, async (req, res, next) => {
  try {
    const result = await tiktok("/video/list/?fields=id,title,video_description,duration,cover_image_url,share_url,create_time", req.tiktok.accessToken, { method: "POST", body: { cursor: 0, max_count: 20 } });
    res.json({ videos: result.data?.videos || [], cursor: result.data?.cursor, has_more: result.data?.has_more });
  } catch (error) { next(error); }
});

app.post("/api/logout", requireSession, (req, res) => {
  sessions.delete(req.sid);
  res.setHeader("Set-Cookie", `zaim_session=; ${cookieOptions(0)}`);
  res.json({ ok: true });
});

app.post("/api/publish", requireSession, upload.single("video"), async (req, res, next) => {
  try {
    const file = req.file;
    const caption = String(req.body.caption || "").trim();
    const privacyLevel = String(req.body.privacy_level || "");
    if (!file || file.mimetype !== "video/mp4" || !file.originalname.toLowerCase().endsWith(".mp4")) return res.status(400).json({ error: "Choose an MP4 video." });
    if (!caption || caption.length > 2200) return res.status(400).json({ error: "Enter a caption of 1–2200 characters." });
    if (req.body.disable_comment !== "true" && req.body.disable_comment !== "false") return res.status(400).json({ error: "Invalid comment setting." });
    if (req.body.disable_duet !== "true" && req.body.disable_duet !== "false") return res.status(400).json({ error: "Invalid Duet setting." });
    if (req.body.disable_stitch !== "true" && req.body.disable_stitch !== "false") return res.status(400).json({ error: "Invalid Stitch setting." });

    const creatorResult = await tiktok("/post/publish/creator_info/query/", req.tiktok.accessToken, { method: "POST", body: {} });
    const creator = creatorResult.data || {};
    if (!creator.privacy_level_options?.includes(privacyLevel)) return res.status(400).json({ error: "That privacy option is not currently available for your TikTok account. Refresh the page and choose another." });
    const size = file.buffer.length;
    const chunkSize = size <= 64 * 1024 * 1024 ? size : 10 * 1024 * 1024;
    const totalChunkCount = Math.ceil(size / chunkSize);
    const init = await tiktok("/post/publish/video/init/", req.tiktok.accessToken, {
      method: "POST",
      body: { post_info: { title: caption, privacy_level: privacyLevel, disable_comment: req.body.disable_comment === "true", disable_duet: req.body.disable_duet === "true", disable_stitch: req.body.disable_stitch === "true" }, source_info: { source: "FILE_UPLOAD", video_size: size, chunk_size: chunkSize, total_chunk_count: totalChunkCount } },
    });
    const uploadUrl = init.data?.upload_url;
    const publishId = init.data?.publish_id;
    if (!uploadUrl || !publishId) return res.status(502).json({ error: "TikTok did not initialize the video upload." });

    for (let start = 0; start < size; start += chunkSize) {
      const endExclusive = Math.min(start + chunkSize, size);
      const end = endExclusive - 1;
      const chunk = file.buffer.subarray(start, endExclusive);
      const uploadResponse = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Length": String(chunk.length), "Content-Range": `bytes ${start}-${end}/${size}` }, body: chunk });
      if (!uploadResponse.ok) throw new Error(`TikTok upload failed (HTTP ${uploadResponse.status}).`);
    }
    const status = await tiktok("/post/publish/status/fetch/", req.tiktok.accessToken, { method: "POST", body: { publish_id: publishId } });
    res.json({ publish_id: publishId, status: status.data?.status || "PROCESSING", status_details: status.data || {} });
  } catch (error) { next(error); }
});

app.use((error, _req, res, _next) => {
  const status = Number(error.statusCode) || (error instanceof multer.MulterError ? 400 : 500);
  if (status === 500) console.error("ZAIM request failed:", error.message);
  res.status(status).json({ error: status === 500 ? "The request could not be completed. Check the app configuration and try again." : error.message });
});

app.listen(port, "0.0.0.0", () => console.log(`ZAIM listening on port ${port}`));
