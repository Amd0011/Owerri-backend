# Owerri Campus Lifestyle — deployable bundle

This folder is ready to become a Render web service. It contains the game and its
Bun + SQLite backend; the backend serves the game at `/` and the API under `/api`.

## Deploy on Render (free, ~5 minutes)

1. Create a new **public** GitHub repo and upload these files (drag the folder onto
   the repo page, or use "Add file → Upload files").
2. Render → **New → Blueprint** → pick the repo → Apply. It reads `render.yaml`.
   (Or New → Web Service → Runtime: Docker, Dockerfile path `server/Dockerfile`,
   context `.`.)
3. Wait for the first build. Open the URL it gives you — you should see the game,
   and `URL/api/health` should answer `{"ok":true,...}`.
4. Copy that URL (no trailing slash).

## Point the published game at it

In `game/index.html`, one line near the top:

```html
<script>window.OWERRI_API = "";</script>
```

Put the Render URL inside the quotes, then re-upload the game to itch:

```html
<script>window.OWERRI_API = "https://owerri-campus-backend.onrender.com";</script>
```

Until you do, the game hides the account button and simply saves on the device.

## Notes

- Free Render instances sleep after ~15 minutes idle; the first request afterwards
  takes a few seconds. The game stays playable offline and syncs when the server answers.
- Without a paid disk, the SQLite file resets on each redeploy. Accounts and scores
  work between deploys; add a disk mounted at `/data` if you want them permanent.
- The API allows any origin on purpose, so the itch.io iframe can call it.
