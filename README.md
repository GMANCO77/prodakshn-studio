# Prodakshn Studio · Продакшн Студио

Prodakshn Studio lets video teams review a cut with timestamped comments, edit footage from a transcript, and render previews and final videos in the background.

## What problem does it solve?

When a reviewer says “trim this pause,” a new cut can make the timestamp misleading. Studio keeps the comment attached to the version they watched. The editor can jump to the pause in that cut and compare it with the next one.

![Studio showing a vertical video, timestamped comments on the current cut, and the project queue](docs/studio.png)

<a id="демо-за-пару-минут"></a>

## Quick start

Try the web demo with Git, Node.js 22.16 or later, and npm. It runs locally with sample projects and a short silent clip. You don't need an account or API keys.

```sh
git clone https://github.com/GMANCO77/prodakshn-studio.git
cd prodakshn-studio/studio
npm ci --ignore-scripts
npm run ui:mock
```

Open [localhost:5199](http://localhost:5199/). The first launch can take about a minute. The interface is in Russian.

- Choose the video about subscriber growth (**рост подписчиков**) and click **Открыть ролик** (Open video).
- Click the **00:01** comment. Play the clip to see which pause the reviewer wants to shorten.
- Add a comment, then switch versions to see which feedback belongs to each cut.

Restarting the demo resets your changes. To render your own footage, [set up a server, media folder, and worker](docs/setup.md).

## Who uses it?

**Creators and reviewers** can point to a frame and explain what needs to change. **Editors** can track feedback across revisions and keep working while a render runs.

**Public examples of teams using Studio**  
[ДОПИСАТЬ]

## Report a bug

[Search existing issues](https://github.com/GMANCO77/prodakshn-studio/issues) or [open a bug report](https://github.com/GMANCO77/prodakshn-studio/issues/new). Include your operating system, Node.js version, steps to reproduce, what you expected, and what happened. If possible, reproduce the problem in the demo.

For security issues, [report privately](https://github.com/GMANCO77/prodakshn-studio/security/advisories/new) using the [security guide](SECURITY.md). Keep credentials and client footage out of reports.

## Who maintains it?

[ДОПИСАТЬ]

[Contributing](CONTRIBUTING.md) · [Setup and rendering](docs/setup.md) · [Video styles](docs/styles.md) · [Release history](docs/history.md) · [MIT license](LICENSE) · [Third-party notices](docs/credits.md)
