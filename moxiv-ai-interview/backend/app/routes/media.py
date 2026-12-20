"""Serves stored files through signed links (see storage.signed_url)."""
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from app import storage

router = APIRouter(prefix="/api")

# Anything but a PDF is shown, if a browser opens it directly, in a sandbox with
# no scripts — so a stored file can never act as a page of this site. PDFs are
# left out: the sandbox would stop the browser's own PDF viewer.
_SANDBOX = "default-src 'none'; img-src 'self'; media-src 'self'; sandbox"


@router.get("/media/{token}")
def media(token: str):
    try:
        key = storage.verify(token)
    except ValueError:
        # One answer for every bad link: it says nothing about why.
        raise HTTPException(status_code=403, detail="This link is invalid or has expired")
    if not storage.exists(key):
        raise HTTPException(status_code=404, detail="Not found")
    media_type = storage.content_type(key)
    # CVs, recordings and photos are personal data: never kept in a cache.
    headers = {"Cache-Control": "private, no-store"}
    if media_type != "application/pdf":
        headers["Content-Security-Policy"] = _SANDBOX
    # FileResponse answers Range requests, which is what lets a viewer seek
    # through a long interview recording instead of downloading all of it.
    return FileResponse(storage.path_for(key), media_type=media_type, headers=headers)
