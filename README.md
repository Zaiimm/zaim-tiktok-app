# ZAIM TikTok integration app

Deployable Node.js web app for a TikTok Developer app review. It implements a basic TikTok Login Kit authorization flow, displays the authorized profile and recent videos, and provides a user-confirmed Content Posting API Direct Post form.

## Before deployment

1. Create TikTok Login Kit and Content Posting API products. Enable Direct Post. Request `user.info.basic`, `video.list`, and `video.publish`; add Display API if the portal requires it for `video.list`.
2. Deploy this project as a public HTTPS web service. Render is supported through `render.yaml`.
3. Set `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, and `SESSION_SECRET` as private hosting environment variables. Do not commit `.env` or share secrets in chat.
4. After deployment, set `TIKTOK_REDIRECT_URI` to `https://YOUR-SERVICE.onrender.com/auth/tiktok/callback` in the hosting service and register that exact URI in the TikTok Login Kit Web settings.
5. Verify the deployed website URL property with TikTok. The supplied verification signature file is served at the project root.
6. Open the deployed site, sign in using TikTok's sandbox/test account, and verify profile lookup, video list, and the post flow. Then record the actual sandbox flow for TikTok's demo requirement.

## Render deployment

Create a Render Web Service from a GitHub repository containing this project. Use the included `render.yaml`, or set build command `npm install` and start command `npm start`. Add the TikTok client key and secret in Render's Environment settings. Once Render shows its public URL, set the exact callback URL and redeploy.

## Data handling

OAuth state is short-lived and stored in process memory. Access and refresh tokens are kept only in process memory, keyed by an HTTP-only secure session cookie, and are lost when the service restarts. Uploaded video is buffered temporarily to make the TikTok upload, then released. Do not scale to multiple instances without adding shared secure session storage. Review the privacy policy if hosting or storage changes.

## Limits

- This is a single-instance review/demo implementation; sessions and tokens are not persistent.
- Direct posting is initiated by the user after reviewing the target account, video, caption, privacy, and toggles.
- TikTok app audit is still required for public direct posting. TikTok may return private-only publishing options before audit.
- TikTok APIs and required review flows can change; validate against current developer documentation before submission.
