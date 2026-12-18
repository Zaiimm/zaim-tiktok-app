const statusEl = document.querySelector("#status");
const accountEl = document.querySelector("#account");
const publisherEl = document.querySelector("#publisher");
const connectEl = document.querySelector("#connect");
const disconnectEl = document.querySelector("#disconnect");

async function api(path, options) {
  const response = await fetch(path, { credentials: "same-origin", ...options });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result;
}

function setStatus(message) { statusEl.textContent = message; }

async function loadAccount() {
  try {
    const result = await api("/api/account");
    if (!result.connected) return;
    connectEl.hidden = true;
    disconnectEl.hidden = false;
    accountEl.hidden = false;
    publisherEl.hidden = false;
    document.querySelector("#profile").textContent = `Connected as ${result.profile.display_name || "TikTok creator"}`;
    const privacy = document.querySelector("#privacy");
    privacy.replaceChildren(...result.creator.privacy_level_options.map((level) => {
      const option = document.createElement("option");
      option.value = level;
      option.textContent = ({ PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only you" })[level] || level;
      return option;
    }));
    setStatus("TikTok account connected.");
  } catch (error) {
    setStatus(error.message);
  }
}

document.querySelector("#refresh").addEventListener("click", async () => {
  const target = document.querySelector("#videos");
  target.textContent = "Loading videos…";
  try {
    const result = await api("/api/videos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
    target.replaceChildren();
    for (const video of result.videos || []) {
      const row = document.createElement("div");
      row.className = "video";
      const link = document.createElement("a");
      link.href = video.share_url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = video.title || video.video_description || `TikTok video (${video.duration || "unknown"} sec)`;
      row.append(link);
      target.append(row);
    }
    if (!result.videos?.length) target.textContent = "No videos returned for this account.";
  } catch (error) { target.textContent = error.message; }
});

disconnectEl.addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  location.reload();
});

document.querySelector("#post-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const file = form.video.files[0];
  if (!file) return;
  const privacy = form.privacy_level.value;
  const caption = form.caption.value;
  const account = document.querySelector("#profile").textContent;
  const confirmed = window.confirm(`Post ${file.name} to ${account}?\n\nVisibility: ${privacy}\nCaption: ${caption}\n\nTikTok will receive this video and its post details.`);
  if (!confirmed) return;

  const button = document.querySelector("#publish");
  button.disabled = true;
  setStatus("Uploading to TikTok…");
  try {
    const data = new FormData(form);
    for (const field of ["disable_comment", "disable_duet", "disable_stitch"]) data.set(field, String(form.elements[field].checked));
    const result = await api("/api/publish", { method: "POST", body: data });
    setStatus(`TikTok accepted the post request. Publish ID: ${result.publish_id}\nStatus: ${result.status}`);
  } catch (error) { setStatus(error.message); }
  finally { button.disabled = false; }
});

if (new URLSearchParams(location.search).has("connected")) history.replaceState({}, "", "/");
if (new URLSearchParams(location.search).has("error")) setStatus(`TikTok sign-in error: ${new URLSearchParams(location.search).get("error")}`);
loadAccount();
