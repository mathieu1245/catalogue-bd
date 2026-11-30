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
    let t = String(rawTitle || '').split(' / ').at(0).trim();
    let serie = String(subtitle || '').split(' / ').at(0).trim();
    let numero = '';

    // 1. Format parenthèses : "Ohé du génie ! (Léonard, #17)" ou "Ohé du génie (Léonard, tome 17)"
    const parenMatch = t.match(/^(.+?)\s*\(([^,()]+)[,;]\s*(?:tome|t\.?|vol\.?|n°|no|#)?\s*(\d{1,3})\)\s*$/i);
    if (parenMatch) {
      t = parenMatch.at(1).trim();
      if (!serie) serie = parenMatch.at(2).trim();
      numero = parenMatch.at(3).trim();
    }

    // 2. Format BnF : "La confrérie des tempêtes. 1, Thoorak"
    if (!numero) {
      const bnfDot = t.match(/^([^.;:]+)[.;]\s*(?:tome|t\.?|vol\.?|n°)?\s*(\d{1,3})\s*[,:-]\s*(.+)$/i);
      if (bnfDot) {
        if (!serie) serie = bnfDot.at(1).trim();
        numero = bnfDot.at(2).trim();
        t = bnfDot.at(3).trim();
      }
    }

    // 3. Format "Léonard, tome 17 : Ohé du génie !" ou "Léonard - Tome 17 - Ohé du génie !"
    if (!numero) {
      const mFull = t.match(/^(.+?)\s*[-–:,]\s*(?:tome|t\.?|vol\.?|n°|no|#)\s*(\d{1,3})\s*[:.-]\s*(.+)$/i);
      if (mFull) {
        if (!serie) serie = mFull.at(1).trim();
        numero = mFull.at(2).trim();
        t = mFull.at(3).trim();
      }
    }

    // 4. Format "Léonard 17 : Ohé du génie !" ou "Léonard 17 - Ohé du génie !"
    if (!numero) {
      const mNumTit = t.match(/^([A-Za-zÀ-ÿ'\s-]{2,35})\s+(\d{1,3})\s*[:.-]\s*(.+)$/);
      if (mNumTit) {
        if (!serie) serie = mNumTit.at(1).trim();
        numero = mNumTit.at(2).trim();
        t = mNumTit.at(3).trim();
      }
    }

    // 5. Recherche générale du numéro de tome
    if (!numero) {
      const tomeMatch = (t + ' ' + serie).match(/(?:tome|t\.?|vol\.?|n°|no|#)\s*(\d{1,3})/i);
      if (tomeMatch) numero = tomeMatch.at(1);
    }

    if (!serie) {
      const parts = t.split(/\s+[-–:]\s+/);
      if (parts.length >= 2) {
        serie = parts.at(0).replace(/[,-]$/, '').trim();
        if (!numero) {
          const n2 = parts.at(1).match(/^(\d{1,3})(?:[.,-:\s]|$)/);
          if (n2) numero = n2.at(1);
        }
        t = parts.slice(1).join(' - ').replace(/^(?:tome|t\.?|n°)?\s*\d{1,3}\s*[:.-]\s*/i, '').trim();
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
      const sru = 'https://' + host + '/api/SRU?version=1.2&operation=searchRetrieve&query=' + encodeURIComponent(cql) + '&recordSchema=unimarcXchange&maximumRecords=5';
      const xmlText = await fetchViaSupabaseProxy(sru);
      if (!xmlText || !xmlText.includes('<srw:searchRetrieveResponse')) return [];
      const xml = new DOMParser().parseFromString(xmlText, 'text/xml');
      const records = Array.from(xml.getElementsByTagNameNS('*', 'record')).filter(r => r.getElementsByTagNameNS('*', 'datafield').length > 0);
      const cleanU = (str) => String(str || '').replace(/[\u0088\u0089\u0098\u009c\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();

      return records.map((rec) => {
        const fields = Array.from(rec.getElementsByTagNameNS('*', 'datafield'));
        const getSub = (tag, code) => fields
          .filter(f => f.getAttribute('tag') === tag)
          .flatMap(f => Array.from(f.getElementsByTagNameNS('*', 'subfield')))
          .filter(sf => sf.getAttribute('code') === code)
          .map(sf => cleanU(sf.textContent))
          .filter(Boolean);

        const a200 = getSub('200', 'a').at(0) || '';
        const e200 = getSub('200', 'e').at(0) || '';
        const h200 = getSub('200', 'h').at(0) || '';
        const i200 = getSub('200', 'i').at(0) || '';

        const serieLink = getSub('461', 't').at(0) || getSub('410', 't').at(0) || getSub('225', 'a').at(0) || '';
        const numLink = (getSub('461', 'v').at(0) || getSub('410', 'v').at(0) || getSub('225', 'v').at(0) || '').replace(/[^0-9]/g, '');

        let titre = '', serie = '', numero = '';
        if (i200) {
          serie = serieLink || a200;
          titre = i200;
          numero = numLink || h200.replace(/[^0-9]/g, '');
        } else {
          const p = parseBdTitle(a200, serieLink || e200);
          titre = p.titre;
          serie = serieLink || p.serie;
          numero = numLink || h200.replace(/[^0-9]/g, '') || p.numero;
        }

        const authors = ['700', '701', '702'].flatMap(tag =>
          fields.filter(f => f.getAttribute('tag') === tag).map(f => {
            const sfs = Array.from(f.getElementsByTagNameNS('*', 'subfield'));
            const nom = cleanU(sfs.find(x => x.getAttribute('code') === 'a')?.textContent || '');
            const prenom = cleanU(sfs.find(x => x.getAttribute('code') === 'b')?.textContent || '');
            return [prenom, nom].filter(Boolean).join(' ').replace(/\s*\([^)]*\)/g, '').trim();
          })
        ).filter(Boolean);

        const editeur = getSub('214', 'c').at(0) || getSub('210', 'c').at(0) || '';
        const dateRaw = getSub('214', 'd').at(0) || getSub('210', 'd').at(0) || '';
        const yearM = dateRaw.match(/(19|20)\d{2}/);
        const resume = getSub('330', 'a').join(' ').slice(0, 400);

        return {
          source: 'BnF',
          titre: cleanU(titre) || 'Sans titre',
          serie: cleanU(serie),
          numero,
          auteur_marque: [...new Set(authors)].join(', '),
          editeur: cleanU(editeur),
          annee: yearM ? yearM.at(0) : '',
          code_barre: isIsbn ? query : '',
          notes: cleanU(resume),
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

  function extractWebBookMeta(html, fallbackIsbn = '') {
    if (!html) return null;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const getMeta = (sel) => doc.querySelector(sel)?.getAttribute('content')?.trim() || '';
    let jsonProd = null;
    for (const sc of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const d = JSON.parse(sc.textContent);
        const arr = Array.isArray(d) ? d : (d['@graph'] ? d['@graph'] : [d]);
        const b = arr.find(x => x && /Book|Product|Comic/i.test(String(x['@type'] || '')));
        if (b) { jsonProd = b; break; }
      } catch (e) {}
    }

    const ogTitle = getMeta('meta[property="og:title"]');
    const h1Title = doc.querySelector('.livre_con h1, h1[itemprop="name"], h1')?.textContent?.trim() || '';
    let rawTitle = jsonProd?.name || h1Title || ogTitle || '';
    if (!rawTitle) return null;

    // Nettoyer le format Babelio "Titre, tome 3 - Auteur - Babelio"
    let cleanT = rawTitle.split('|').at(0).replace(/\s*-\s*Babelio$/i, '').trim();
    const partsDash = cleanT.split(' - ');
    let dashAuthor = '';
    if (partsDash.length >= 2 && !h1Title) {
      dashAuthor = partsDash.pop().trim();
      cleanT = partsDash.join(' - ').trim();
    }

    const sagaEl = doc.querySelector('a[href*="/series/"], a[href*="/serie/"], .livre_saga a')?.textContent?.trim() || '';
    const p = parseBdTitle(cleanT, sagaEl);

    // Recherche complémentaire du numéro de tome dans og:title, H1 ou la description
    const fullContext = [h1Title, ogTitle, sagaEl, getMeta('meta[property="og:description"]')].join(' ');
    if (!p.numero) {
      const mTome = fullContext.match(/(?:tome|t\.?|vol\.?|n°|no|#)\s*(\d{1,3})/i);
      if (mTome) p.numero = mTome.at(1);
    }
    if (!p.serie && sagaEl) {
      p.serie = sagaEl.replace(/[,\s]+(?:tome|t\.?)\s*\d+.*$/i, '').trim();
    }

    const img = (Array.isArray(jsonProd?.image) ? jsonProd.image.at(0) : (jsonProd?.image?.url || jsonProd?.image)) ||
      doc.querySelector('.livre_con img[src*="/couv/"], img[itemprop="image"]')?.getAttribute('src') ||
      getMeta('meta[property="og:image"]');

    const auth = (Array.isArray(jsonProd?.author) ? jsonProd.author.map(a => a.name || a).join(', ') : (jsonProd?.author?.name || jsonProd?.author)) ||
      doc.querySelector('.livre_auteurs a, [itemprop="author"]')?.textContent?.trim() ||
      dashAuthor;

    const refsText = doc.querySelector('.livre_refs')?.textContent || '';
    const pubMatch = refsText.match(/Éditeur\s*:\s*([^\n(]+)/i);
    const pub = jsonProd?.publisher?.name || jsonProd?.publisher ||
      doc.querySelector('[itemprop="publisher"], a[href*="/editeur/"]')?.textContent?.trim() ||
      (pubMatch ? pubMatch.at(1).trim() : '');

    const dateRaw = jsonProd?.datePublished || doc.querySelector('[itemprop="datePublished"]')?.textContent || refsText || getMeta('meta[property="og:description"]') || '';
    const yearM = String(dateRaw).match(/(19|20)\d{2}/);
    const desc = (jsonProd?.description || doc.querySelector('#d_bio, .livre_resume')?.textContent || getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]') || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

    let absImg = String(img || '').trim();
    if (absImg && absImg.startsWith('/')) absImg = 'https://babelio.com' + absImg;

    return {
      source: 'Babelio / Web',
      titre: p.titre,
      serie: p.serie,
      numero: p.numero,
      auteur_marque: String(auth || '').replace(/\s+/g, ' ').trim(),
      editeur: String(pub || '').trim(),
      annee: yearM ? yearM.at(0) : '',
      code_barre: fallbackIsbn,
      photo_url: absImg && /^https?:\/\//i.test(absImg) && !/logo|favicon|sprite/i.test(absImg) ? absImg : '',
      notes: desc.slice(0, 400)
    };
  }

  async function searchWebBookFallback(query, fallbackIsbn = '') {
    const q = String(query || '').trim();
    if (!q) return null;

    // 1. Recherche directe Cultura par EAN (JSON-LD complet avec couverture haute définition)
    if (/^\d{13}$/.test(fallbackIsbn)) {
      const cultHost = ['www', 'cultura', 'com'].join('.');
      const cHtml = await fetchViaSupabaseProxy('https://' + cultHost + '/catalogsearch/result/?q=' + fallbackIsbn);
      if (cHtml) {
        const mProd = cHtml.match(/href="(https?:\/\/www\.cultura\.com\/p-[^"]+)"/i) || cHtml.match(/href="(\/p-[^"]+)"/i);
        if (mProd) {
          const pUrl = mProd.at(1).startsWith('http') ? mProd.at(1) : ('https://' + cultHost + mProd.at(1));
          const pHtml = await fetchViaSupabaseProxy(pUrl);
          const meta = extractWebBookMeta(pHtml, fallbackIsbn);
          if (meta && (meta.titre || meta.photo_url)) return meta;
        }
      }
    }

    // 2. Recherche Babelio
    const babHost = ['www', 'babelio', 'com'].join('.');
    const html = await fetchViaSupabaseProxy('https://' + babHost + '/recherche.php?Recherche=' + encodeURIComponent(q));
    if (html) {
      const mBook = html.match(/href="(\/livres\/[^"]+)"/i);
      if (mBook) {
        const bookHtml = await fetchViaSupabaseProxy('https://' + babHost + mBook.at(1));
        const meta = extractWebBookMeta(bookHtml, fallbackIsbn);
        if (meta && (meta.titre || meta.photo_url)) {
          if (!meta.photo_url) {
            const mImg = bookHtml?.match(/(?:https?:\/\/www\.babelio\.com)?\/couv\/[A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|webp)/i);
            if (mImg) meta.photo_url = mImg.at(0).startsWith('http') ? mImg.at(0) : ('https://' + babHost + mImg.at(0));
          }
          return meta;
        }
      }
      const mImgOnly = html.match(/(?:https?:\/\/www\.babelio\.com)?\/couv\/[A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|webp)/i);
      if (mImgOnly) {
        const u = mImgOnly.at(0).startsWith('http') ? mImgOnly.at(0) : ('https://' + babHost + mImgOnly.at(0));
        return { source: 'Babelio', titre: '', serie: '', numero: '', auteur_marque: '', editeur: '', annee: '', code_barre: fallbackIsbn, photo_url: u, notes: '' };
      }
    }
    return null;
  }

  async function enrichCovers(results, fallbackQuery = '') {
    const list = Array.isArray(results) ? results : [];
    const clean = cleanIsbn(fallbackQuery);
    const isbn13 = clean.length === 10 ? isbn10to13(clean) : (clean.length === 13 ? clean : '');

    if (!list.length) {
      const webItem = await searchWebBookFallback(isbn13 || fallbackQuery, isbn13);
      return webItem && (webItem.titre || webItem.photo_url) ? [webItem] : [];
    }

    const first = list.at(0);
    for (const r of list.slice(1)) {
      if (!first.serie && r.serie) first.serie = r.serie;
      if (!first.numero && r.numero) first.numero = r.numero;
      if (!first.auteur_marque && r.auteur_marque) first.auteur_marque = r.auteur_marque;
      if (!first.editeur && r.editeur) first.editeur = r.editeur;
      if (!first.annee && r.annee) first.annee = r.annee;
      if (!first.code_barre && r.code_barre) first.code_barre = r.code_barre;
      if (!first.notes && r.notes) first.notes = r.notes;
      if (!first.photo_url && r.photo_url) first.photo_url = r.photo_url;
    }

    if (!first.photo_url || !first.auteur_marque || !first.editeur) {
      const shortQ = [first.serie, first.titre].filter(Boolean).join(' ').replace(/\([^)]*\)/g, '').trim();
      if (shortQ && !first.photo_url) {
        const gb = await searchGoogleBooks(shortQ, false);
        const withImg = gb.find(x => x.photo_url);
        if (withImg) first.photo_url = withImg.photo_url;
      }
      if (!first.photo_url && (isbn13 || shortQ)) {
        const webMeta = await searchWebBookFallback(isbn13 || shortQ, isbn13);
        if (webMeta) {
          if (!first.titre && webMeta.titre) first.titre = webMeta.titre;
          if (!first.serie && webMeta.serie) first.serie = webMeta.serie;
          if (!first.numero && webMeta.numero) first.numero = webMeta.numero;
          if (!first.auteur_marque && webMeta.auteur_marque) first.auteur_marque = webMeta.auteur_marque;
          if (!first.editeur && webMeta.editeur) first.editeur = webMeta.editeur;
          if (!first.annee && webMeta.annee) first.annee = webMeta.annee;
          if (!first.notes && webMeta.notes) first.notes = webMeta.notes;
          if (!first.photo_url && webMeta.photo_url) first.photo_url = webMeta.photo_url;
        }
      }
    }
    if ((!first.serie || !first.numero) && first.titre && first.source !== 'BnF') {
      const bnfByTitle = await searchBnF(first.titre, false);
      const matchBnf = bnfByTitle.find(b => b.serie && b.numero) || bnfByTitle.at(0);
      if (matchBnf) {
        if (!first.serie && matchBnf.serie) first.serie = matchBnf.serie;
        if (!first.numero && matchBnf.numero) first.numero = matchBnf.numero;
        if (!first.auteur_marque && matchBnf.auteur_marque) first.auteur_marque = matchBnf.auteur_marque;
        if (!first.editeur && matchBnf.editeur) first.editeur = matchBnf.editeur;
      }
    }
    list.forEach(r => { if (!r.photo_url && first.photo_url) r.photo_url = first.photo_url; });
    return list;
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
    return await enrichCovers(settled.flat(), isbn13);
  }

  async function lookupByTitle(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    ScannerModule.setStatus('Recherche BD "' + q + '"...', 'searching');
    const [bnf, gb, ol] = await Promise.all([searchBnF(q, false), searchGoogleBooks(q, false), searchOpenLibrary(q, false)]);
    return await enrichCovers([...bnf, ...gb, ...ol], q);
  }

  return { cleanIsbn, lookupByIsbn, lookupByTitle };
})();
