# PaintTheNews

## Description
PaintTheNews is a project that generates abstract emotional paintings based on the latest news headlines.  Content is published automaticly to https://paintthenews.com

## Installation
To install the required dependencies, run:
```
pip install -r requirements.txt
```

## Usage
To run the project, execute:
```
python main.py
```

### Tests
To run the unit tests, execute:
```
python -m unittest
```

## Features
- Fetches the latest news headlines
- Generates abstract paintings based on the headlines
- Creates a video from the generated paintings
- Automatically pushes updates to GitHub

### Star ratings
Visitors can rate each painting from 1 to 5 stars. Votes go to a small Cloudflare Pages
worker (`website/_worker.js`) that stores them in a free Cloudflare D1 database. Each run,
`ratings.py` copies the averages into `paint_the_news.db` and `gallery.py` bakes them into
the gallery, so browsing the gallery costs no API calls.

- The D1 database is `paintthenews`; `wrangler.toml` binds it to the site as `RATINGS_DB`.
- `ratings.py` reads D1 with wrangler's login (`wrangler login`), set in a git-ignored `.env`:
  `D1_DATABASE_NAME=paintthenews` and `WRANGLER=<path to wrangler>` (cron's PATH lacks nvm).
  An API token also works; see the top of `ratings.py`.
- `python ratings.py setup` creates the table (already done); `python ratings.py` syncs and prints a summary.
- If `.env` is missing, the stars are hidden and the site works as before.

## Contributing
Contributions are welcome! Please fork the repository and submit a pull request.

## Acknowledgements
- [NYT](https://www.nytimes.com/) for the public RSS feeds
- [Feedparser](https://github.com/kurtmckee/feedparser) for parsing RSS feeds
- [Diffusers](https://github.com/huggingface/diffusers) for the Stable Diffusion models
- [Cloudflair](https://www.cloudflare.com/) for hosting
