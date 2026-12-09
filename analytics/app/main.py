from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .routers import datasets, analytics, chat_context, health

app = FastAPI(title="CommercePilot Analytics", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["http://127.0.0.1:4000","http://127.0.0.1:5173","http://127.0.0.1:5500"], allow_methods=["*"], allow_headers=["*"])
app.include_router(health.router)
app.include_router(datasets.router, prefix="/analytics")
app.include_router(analytics.router, prefix="/analytics")
app.include_router(chat_context.router, prefix="/analytics")
