# Prodakshn Studio

A collaborative video production workspace for reviewing cuts, leaving timestamped feedback and rendering revisions on a separate machine. The interface is in Russian. The web demo uses synthetic data, a silent sample clip and an in-memory API.

[![Studio review workspace](studio.png)](../README.md)

## Try the web demo

Use Node.js 22.16 or newer, npm and Git.

```sh
git clone https://github.com/GMANCO77/prodakshn-studio.git
cd prodakshn-studio/studio
npm ci --ignore-scripts
npm run ui:mock
```

The first launch may take a minute. Open [localhost:5199](http://localhost:5199/), click **Открыть ролик** on the first project, then click a timestamp to review a comment in context. Restart the server to reset the sample workspace.

## Development

Run `npm run build` and `npm test` in `studio/`. The web UI, Electron client and background worker share the same revision schema. The renderer combines a Python pipeline, FFmpeg and Remotion. Running the full stack requires your own Supabase project, API deployment, worker and media. Some templates need additional licensed assets. See [setup](setup.md) and [third-party notices](credits.md).

Historical tags preserve filtered Studio source snapshots. Use the current main branch for development. The code is [MIT licensed](../LICENSE).
