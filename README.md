# 🗞 NewsAgg – News Aggregator

A clean, production-ready **Flask** news aggregator that fetches real-time headlines from [NewsAPI](https://newsapi.org/), with bookmarking, category filtering, search, and a dark mode toggle.

---

## ✨ Features

- 🔴 **Live headlines** via NewsAPI
- 🗂 **Category filtering**: Business, Entertainment, Health, Science, Sports, Technology
- 🔍 **Full-text search** with relevance / date sorting
- 🌍 **Country selector** (US, UK, India, Australia, Canada, Germany, France, Japan)
- 🔖 **Bookmarking** with SQLite persistence
- 🌙 **Dark mode** (CSS + localStorage)
- 📱 **Mobile-first responsive** design
- ⏳ **Loading indicator**
- ⚠️ **Graceful error handling** for API failures
- 📄 **Pagination** (up to 10 pages)

---

## 📸 Screenshots

> _Add screenshots here after running the app._

---

## 🚀 Quick Start

### 1. Clone / download the project

```bash
git clone https://github.com/yourname/news-aggregator.git
cd news-aggregator
```

### 2. Create and activate a virtual environment

```bash
# macOS / Linux
python3 -m venv venv
source venv/bin/activate

# Windows
python -m venv venv
venv\Scripts\activate
```

### 3. Install dependencies

```bash
pip install -r requirements.txt
```

### 4. Get a free NewsAPI key

1. Go to [https://newsapi.org/register](https://newsapi.org/register)
2. Sign up for a free account
3. Copy your API key from the dashboard

> **Free tier note:** The NewsAPI free plan is limited to **developer use** (localhost only) and 100 requests / day. For production, upgrade to a paid plan.

### 5. Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in your key:

```env
NEWS_API_KEY=your_actual_api_key_here
SECRET_KEY=some-long-random-string
FLASK_DEBUG=true
PORT=5000
```

### 6. Run the application

```bash
python app.py
```

Open your browser at **[http://127.0.0.1:5000](http://127.0.0.1:5000)**

---

## 📁 Project Structure

```
news-aggregator/
│
├── app.py                  # Flask application (factory pattern)
├── requirements.txt        # Python dependencies
├── .env.example            # Environment variable template
├── .env                    # Your local secrets (git-ignored)
├── bookmarks.db            # SQLite database (auto-created)
├── README.md
│
├── static/
│   ├── css/
│   │   └── style.css       # All styles (responsive + dark mode)
│   ├── js/
│   │   └── script.js       # Dark mode, nav, bookmarks, toasts
│   └── images/
│       └── placeholder.svg # Fallback image for articles
│
└── templates/
    ├── base.html           # Navbar, footer, dark toggle
    ├── index.html          # News grid + pagination
    ├── bookmarks.html      # Saved articles
    ├── 404.html
    └── 500.html
```

---

## 🔗 API Routes

| Route | Description |
|---|---|
| `GET /` | Top headlines (filterable by country) |
| `GET /category/<name>` | Headlines by category |
| `GET /search?q=<query>` | Search articles |
| `GET /bookmarks` | View saved bookmarks |
| `POST /bookmark/add` | Save a bookmark (JSON) |
| `POST /bookmark/<id>/delete` | Remove a bookmark |

---

## ⚙️ Configuration

| Variable | Default | Description |
|---|---|---|
| `NEWS_API_KEY` | _(required)_ | Your NewsAPI.org key |
| `SECRET_KEY` | `dev-secret-key` | Flask session secret |
| `FLASK_DEBUG` | `true` | Enable debug mode |
| `PORT` | `5000` | Server port |

---

## 🔮 Future Improvements

- [ ] User authentication (Flask-Login)
- [ ] Multiple news sources / RSS feeds
- [ ] Email digest / newsletter feature
- [ ] Redis caching to reduce API calls
- [ ] Progressive Web App (PWA) support
- [ ] Article reading time estimate
- [ ] Share to social media buttons
- [ ] Admin dashboard for API usage stats
- [ ] Docker / docker-compose setup
- [ ] Unit and integration tests

---

## 📜 License

MIT – free to use and modify.
