window.BDModule = (() => {
  function cleanIsbn(raw) {
    return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  }

  async function searchGoogleBooks(query, isIsbn = false) {
    try {
      const apiKey = window.APP_CONFIG?.GOOGLE_BOOKS_API_KEY;
      const q = isIsbn ? `isbn:${query}` : query;
      const base = `https://googleapis.com{encodeURIComponent(q)}&maxResults=8`;
      let res = await fetch(apiKey ? `${base}&key=${encodeURIComponent(apiKey)}` : base);
      if (!res.ok && apiKey) res = await fetch(base);
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data.items)) return [];

      return data.items.map((item) => {
        const info = item.volumeInfo || {};
        const ids = info.industryIdentifiers || [];
        const isbn13 = ids.find((i) => i.type === 'ISBN_13')?.identifier || (isIsbn ? query : '');
        const img = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '';
        const tomeMatch = (info.title || '').match(/(?:tome|t\.|vol\.|#)\s*(\d+)/i);

        return {
          source: 'Google Books',
          titre: info.title || 'Sans titre',
          serie: info.subtitle || '',
          numero: tomeMatch ? tomeMatch.at(1) : '',
          auteur_marque: Array.isArray(info.authors) ? info.authors.join(', ') : '',
          editeur: info.publisher || '',
          annee: (info.publishedDate || '').slice(0, 4),
          code_barre: isbn13,
          photo_url: img.replace('http://', 'https://')
        };
      });
    } catch (e) {
      console.warn('Erreur Google Books:', e);
      return [];
    }
  }

  async function searchOpenLibrary(query, isIsbn = false) {
    try {
      const url = isIsbn
        ? `https://openlibrary.org{encodeURIComponent(query)}&limit=5`
        : `https://openlibrary.org{encodeURIComponent(query)}&limit=6`;
      const res = await fetch(url);
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data.docs) || !data.docs.length) return [];

      return data.docs.map((doc) => {
        const isbnFound = isIsbn ? query : (Array.isArray(doc.isbn) && doc.isbn.length ? doc.isbn.at(0) : '');
        const coverUrl = doc.cover_i
          ? `https://openlibrary.org{doc.cover_i}-L.jpg`
          : (isbnFound ? `https://openlibrary.org{isbnFound}-L.jpg` : '');
        const tomeMatch = (doc.title || '').match(/(?:tome|t\.|vol\.|#)\s*(\d+)/i);

        return {
          source: 'Open Library',
          titre: doc.title || 'Sans titre',
          serie: '',
          numero: tomeMatch ? tomeMatch.at(1) : '',
          auteur_marque: Array.isArray(doc.author_name) ? doc.author_name.join(', ') : '',
          editeur: Array.isArray(doc.publisher) && doc.publisher.length ? doc.publisher.at(0) : '',
          annee: doc.first_publish_year ? String(doc.first_publish_year) : '',
          code_barre: isbnFound,
          photo_url: coverUrl
        };
      });
    } catch (e) {
      console.warn('Erreur Open Library:', e);
      return [];
    }
  }

  async function lookupByIsbn(rawCode) {
    const isbn = cleanIsbn(rawCode);
    if (!isbn) return [];
    ScannerModule.setStatus(`Recherche de l'ISBN ${isbn}...`, 'searching');
    const [googleResults, olResults] = await Promise.all([
      searchGoogleBooks(isbn, true),
      searchOpenLibrary(isbn, true)
    ]);
    return [...googleResults, ...olResults];
  }

  async function lookupByTitle(title) {
    if (!title.trim()) return [];
    ScannerModule.setStatus(`Recherche "${title}"...`, 'searching');
    const [googleResults, olResults] = await Promise.all([
      searchGoogleBooks(title, false),
      searchOpenLibrary(title, false)
    ]);
    return [...googleResults, ...olResults];
  }

  return { lookupByIsbn, lookupByTitle, cleanIsbn };
})();
