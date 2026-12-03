# Art of Intent

A daily word puzzle. Write prompts that get Arty, a haiku bot, to say three target words without using the blacklisted ones. Fewer attempts and tokens score better.

**Play:** [art-of-intent.netlify.app](https://art-of-intent.netlify.app) · **Discord:** [discord.gg/9XV4HYKZqG](https://discord.gg/9XV4HYKZqG)

## Rules

- Three new target words and a blacklist each UTC day.
- Using a blacklisted or target word in your prompt raises the creep meter. At 100 the game is lost.
- Only winning, honest runs are ranked. Practice replays old days unranked (`?practice=1`).

## Quick start

```bash
cd frontend && npm install && npm run dev      # game UI
cd functions && npm install && npm test        # Cloud Functions logic
npm run build                                  # production build, from the root
```

Functions need `functions/.env`; copy `functions/.env.example`.

## Layout

| Path | What |
|---|---|
| `frontend/` | SvelteKit app (also wrapped by Capacitor for `android/` and `ios/`) |
| `functions/` | Firebase Cloud Functions |
| `firestore.rules` | Access rules |
| `docs/` | [Documentation index](docs/README.md) |
| `scripts/` | Utilities, including the docs lint |

## More

[Contributing](docs/CONTRIBUTING.md) · [Wishlist](docs/future-work.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)
