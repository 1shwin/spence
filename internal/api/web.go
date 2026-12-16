package api

import (
	"bytes"
	"errors"
	"html"
	"io/fs"
	"net/http"
	"strings"
)

// servePage sends the client's only HTML page, which reads the address itself.
func servePage(web fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		page, err := fs.ReadFile(web, "index.html")
		if errors.Is(err, fs.ErrNotExist) {
			http.Error(w, "The web client has not been built. Run: npm run build", http.StatusNotFound)
			return
		}
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		// Link previews need a full address. It is always HTTPS, which Spence needs anyway.
		image := `content="https://` + html.EscapeString(r.Host) + `/preview.png"`
		page = bytes.Replace(page, []byte(`content="/preview.png"`), []byte(image), 1)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.Write(page)
	}
}

func serveFile(web fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("file")
		if info, err := fs.Stat(web, name); err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		// Names in assets/ contain a hash of the contents, so they never change.
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeFileFS(w, r, web, name)
	}
}
