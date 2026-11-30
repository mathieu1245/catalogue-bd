window.BDModule = (() => {
  function cleanIsbn(raw) {
    return String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  }

  function isbn10to13(isbn10) {
    if (!/^\d{9}[\dX]$/.test(isbn10)) return isbn10;
    const core = '978' + isbn10.slice(0, 9);
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(core.charAt(i)) * (i % 2 === 0 ? 1 : 3);
    const check = (10 - (sum % 10)) % 10;
    return core + String(check);
  }

  function parseBdTitle(rawTitle, subtitle = '') {
    let t = String(rawTitle || '').trim();
    let serie = String(subtitle || '').trim();
    let numero = '';
    const tomeMatch = (t + ' ' + serie).match(/(?:tome|t\.?|vol\.?|n\u00b0|no|#)\s*(\d+)/i);
    if (tomeMatch) numero = tomeMatch.at(1);
    const dotNum = t.match(/^([^.;:–-]+)[.;]\s*(\d{1,3})\s*[,:-]\s*(.+)$/);
    if (dotNum) {
      if (!serie) serie = dotNum.at(1).trim();
      if (!numero) numero = dotNum.at(2).trim();
      t = dotNum.at(3).trim();
    } else {
      const parts = t.split(/\s+[-–:]\s*/);
      if (parts.length >= 2) {
        if (!serie) serie = parts.at(0).replace(/[,-]$/, '').trim();
        if (!numero) {
          const n2 = parts.at(1).match(/^(\d+)(?:[.,-:\s]|$)/);
          if (n2) numero = n2.at(1);
        }
      }
    }
    if (!numero) {
      const endNum = t.match(/[,\s]+(\d{1,3})$/);
      if (endNum) {
        numero = endNum.at(1);
        if (!serie) serie = t.slice(0, endNum.index).replace(/[,-]$/, '').trim();
      }
    }
    return { titre: t || 'Sans titre', serie, numero };
  }

  async function fetchViaSupabaseProxy(targetUrl) {
    const sbUrl = (window.APP_CONFIG?.SUPABASE_URL || '').replace(/\/$/, '');
    const sbKey = window.APP_CONFIG?.SUPABASE_ANON_KEY || '';
    if (!sbUrl || !sbKey) return null;
    try {
      const res = await fetch(sbUrl + '/functions/v1/proxy?url=' + encodeURIComponent(targetUrl), {
        headers: { 'apikey': sbKey, 'Authorization': 'Bearer ' + sbKey }
      });
      return res.ok ? await res.text() : null;
    } catch (e) { return null; }
  }

  async function searchBnF(query, isIsbn = false) {
    try {
      const cql = isIsbn ? 'bib.isbn all "' + query + '"' : 'bib.title all "' + query + '" and bib.doctype all "a"';
      const host = ['catalogue', 'bnf', 'fr'].join('.');
      const sru = 'https://' + host + '/api/SRU?version=1.2&operation=searchRetrieve&query=' + encodeURIComponent(cql) + '&recordSchema=dublincore&maximumRecords=5';
      const xmlText = await fetchViaSupabaseProxy(sru);
      if (!xmlText || !xmlText.includes('<srw:searchRetrieveResponse')) return [];
      const xml = new DOMParser().parseFromString(xmlText, 'text/xml');
      const recs = Array.from(xml.getElementsByTagNameNS('*', 'dc'));
      return recs.map((dc) => {
        const get = (n) => Array.from(dc.getElementsByTagNameNS('*', n)).map(e => e.textContent.trim()).filter(Boolean);
        const titles = get('title');
        const rels = get('relation');
        const descs = get('description');
        const rawT = (titles.at(0) || '').split(' / ').at(0);
        const subT = titles.at(1) || rels.at(0) || '';
        const p = parseBdTitle(rawT, subT);
        const dateTxt = get('date').join(' ');
        const yearM = dateTxt.match(/(19|20)\d{2}/);
        const creators = get('creator')
          .map(c => c.replace(/\s*\([^)]*\)/g, '').replace(/\.\s*Auteur.*$/i, '').replace(/\.$/, '').trim())
          .filter(Boolean);
        return {
          source: 'BnF',
          titre: p.titre,
          serie: p.serie,
          numero: p.numero,
          auteur_marque: [...new Set(creators)].join(', '),
          editeur: get('publisher').at(0) || '',
          annee: yearM ? yearM.at(0) : '',
          code_barre: isIsbn ? query : '',
          notes: descs.join(' ').slice(0, 400),
          photo_url: ''
        };
      });
    } catch (e) { return []; }
  }

  async function searchGoogleBooks(query, isIsbn = false) {
    try {
      const apiKey = window.APP_CONFIG?.GOOGLE_BOOKS_API_KEY;
      const q = isIsbn ? 'isbn:' + query : query;
      const base = 'https://www.googleapis.com/books/v1/volumes?q=' + encodeURIComponent(q) + '&maxResults=8';
      let res = await fetch(apiKey ? base + '&key=' + encodeURIComponent(apiKey) : base);
      if (!res.ok && apiKey) res = await fetch(base);
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data.items)) return [];

      return data.items.map((item) => {
        const info = item.volumeInfo || {};
        const ids = info.industryIdentifiers || [];
        const isbn13 = ids.find((i) => i.type === 'ISBN_13')?.identifier || (isIsbn ? query : '');
        const img = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || '';
        const p = parseBdTitle(info.title, info.subtitle);
        return {
          source: 'Google Books',
          titre: p.titre,
          serie: p.serie,
          numero: p.numero,
          auteur_marque: Array.isArray(info.authors) ? info.authors.join(', ') : '',
          editeur: info.publisher || '',
          annee: (info.publishedDate || '').slice(0, 4),
          code_barre: isbn13,
          photo_url: img.replace('http://', 'https://').replace('&edge=curl', '')
        };
      });
    } catch (e) { return []; }
  }
  async function searchOpenLibrary(query, isIsbn = false) {
    try {
      if (isIsbn) {
        const key = 'ISBN:' + query;
        const res = await fetch('https://openlibrary.org/api/books?bibkeys=' + encodeURIComponent(key) + '&format=json&jscmd=data');
        if (res.ok) {
          const data = await res.json();
          const b = data[key];
          if (b) {
            const p = parseBdTitle(b.title, b.subtitle);
            const pub = Array.isArray(b.publishers) && b.publishers.length ? b.publishers.at(0).name : '';
            const auth = Array.isArray(b.authors) ? b.authors.map(a => a.name).join(', ') : '';
            const cov = b.cover?.large || b.cover?.medium || ('https://covers.openlibrary.org/b/isbn/' + query + '-L.jpg?default=false');
            return [{
              source: 'Open Library',
              titre: p.titre,
              serie: p.serie,
              numero: p.numero,
              auteur_marque: auth,
              editeur: pub,
              annee: (b.publish_date || '').match(/\d{4}/)?.at(0) || '',
              code_barre: query,
              photo_url: cov
            }];
          }
        }
      }
      const url = isIsbn ? 'https://openlibrary.org/search.json?isbn=' + encodeURIComponent(query) + '&limit=5' : 'https://openlibrary.org/search.json?q=' + encodeURIComponent(query) + '&limit=6';
      const res = await fetch(url);
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data.docs) || !data.docs.length) return [];
      return data.docs.map((doc) => {
        const isbnFound = isIsbn ? query : (Array.isArray(doc.isbn) && doc.isbn.length ? doc.isbn.at(0) : '');
        const coverUrl = doc.cover_i ? 'https://covers.openlibrary.org/b/id/' + doc.cover_i + '-L.jpg' : (isbnFound ? 'https://covers.openlibrary.org/b/isbn/' + isbnFound + '-L.jpg?default=false' : '');
        const p = parseBdTitle(doc.title);
        return {
          source: 'Open Library',
          titre: p.titre,
          serie: p.serie,
          numero: p.numero,
          auteur_marque: Array.isArray(doc.author_name) ? doc.author_name.join(', ') : '',
          editeur: Array.isArray(doc.publisher) && doc.publisher.length ? doc.publisher.at(0) : '',
          annee: doc.first_publish_year ? String(doc.first_publish_year) : '',
          code_barre: isbnFound,
          photo_url: coverUrl
        };
      });
    } catch (e) { return []; }
  }

  async function findCoverForItem(item) {
    if (!item || item.photo_url) return item?.photo_url || '';
    const shortQ = [item.serie, item.titre].filter(Boolean).join(' ').replace(/\([^)]*\)/g, '').trim();
    if (shortQ) {
      const gb = await searchGoogleBooks(shortQ, false);
      const withImg = gb.find(x => x.photo_url);
      if (withImg) return withImg.photo_url;
    }
    const clean = cleanIsbn(item.code_barre);
    if (clean.length === 13 || clean.length === 10) {
      const isbn13 = clean.length === 10 ? isbn10to13(clean) : clean;
      const olUrl = 'https://covers.openlibrary.org/b/isbn/' + isbn13 + '-L.jpg?default=false';
      try {
        const chk = await fetch(olUrl, { method: 'HEAD' });
        if (chk.ok) return olUrl;
      } catch (e) {}
    }
    const searchQ = clean || shortQ;
    if (searchQ) {
      const babHost = ['www', 'babelio', 'com'].join('.');
      const html = await fetchViaSupabaseProxy('https://' + babHost + '/recherche.php?Recherche=' + encodeURIComponent(searchQ));
      if (html) {
        const mImg = html.match(/(?:https?:\/\/www\.babelio\.com)?\/couv\/[A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|webp)/i);
        if (mImg) {
          const u = mImg.at(0);
          return u.startsWith('http') ? u : ('https://' + babHost + u);
        }
        const mBook = html.match(/href="(\/livres\/[^"]+)"/i);
        if (mBook) {
          const bookHtml = await fetchViaSupabaseProxy('https://' + babHost + mBook.at(1));
          const mOg = bookHtml?.match(/property="og:image"\s+content="([^"]+)"/i) || bookHtml?.match(/content="([^"]+)"\s+property="og:image"/i);
          if (mOg && !/logo|default/i.test(mOg.at(1))) return mOg.at(1);
        }
      }
      const ddgHost = ['html', 'duckduckgo', 'com'].join('.');
      const ddgHtml = await fetchViaSupabaseProxy('https://' + ddgHost + '/html/?q=' + encodeURIComponent('"' + searchQ + '"'));
      if (ddgHtml) {
        const doc = new DOMParser().parseFromString(ddgHtml, 'text/html');
        const links = Array.from(doc.querySelectorAll('a.result__a')).map(a => a.getAttribute('href')).filter(u => u && /^https?:\/\//i.test(u));
        for (const link of links.slice(0, 2)) {
          const pHtml = await fetchViaSupabaseProxy(link);
          const mOg = pHtml?.match(/property="og:image"\s+content="([^"]+)"/i) || pHtml?.match(/content="([^"]+)"\s+property="og:image"/i);
          if (mOg && /^https?:\/\//i.test(mOg.at(1)) && !/logo|favicon|sprite/i.test(mOg.at(1))) return mOg.at(1);
        }
      }
    }
    return '';
  }

  async function enrichCovers(results) {
    if (!Array.isArray(results) || !results.length) return results;
    const first = results.at(0);
    for (const r of results.slice(1)) {
      if (!first.serie && r.serie) first.serie = r.serie;
      if (!first.numero && r.numero) first.numero = r.numero;
      if (!first.auteur_marque && r.auteur_marque) first.auteur_marque = r.auteur_marque;
      if (!first.editeur && r.editeur) first.editeur = r.editeur;
      if (!first.annee && r.annee) first.annee = r.annee;
      if (!first.code_barre && r.code_barre) first.code_barre = r.code_barre;
      if (!first.notes && r.notes) first.notes = r.notes;
      if (!first.photo_url && r.photo_url) first.photo_url = r.photo_url;
    }
    if (!first.photo_url) {
      const found = await findCoverForItem(first);
      if (found) first.photo_url = found;
    }
    results.forEach(r => { if (!r.photo_url && first.photo_url) r.photo_url = first.photo_url; });
    return results;
  }

  async function lookupByIsbn(rawCode) {
    const rawClean = cleanIsbn(rawCode);
    if (!rawClean) return [];
    const isbn13 = rawClean.length === 10 ? isbn10to13(rawClean) : rawClean;
    const isbn10 = rawClean.length === 10 ? rawClean : '';
    ScannerModule.setStatus('Recherche ISBN ' + isbn13 + '...', 'searching');
    const tasks = [searchBnF(isbn13, true), searchGoogleBooks(isbn13, true), searchOpenLibrary(isbn13, true)];
    if (isbn10) tasks.push(searchBnF(isbn10, true), searchGoogleBooks(isbn10, true));
    const settled = await Promise.all(tasks);
    return await enrichCovers(settled.flat());
  }

  async function lookupByTitle(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    ScannerModule.setStatus('Recherche BD "' + q + '"...', 'searching');
    const [bnf, gb, ol] = await Promise.all([searchBnF(q, false), searchGoogleBooks(q, false), searchOpenLibrary(q, false)]);
    return await enrichCovers([...bnf, ...gb, ...ol]);
  }

  return { cleanIsbn, lookupByIsbn, lookupByTitle };
})();
