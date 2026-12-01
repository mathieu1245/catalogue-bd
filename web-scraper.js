window.WebScraperModule = (() => {
  async function fetchHtmlViaSupabaseProxy(targetUrl) {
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

  function extractFromJsonLd(doc) {
    for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const data = JSON.parse(s.textContent);
        const items = Array.isArray(data) ? data : (data['@graph'] ? data['@graph'] : [data]);
        const prod = items.find(x => x && (x['@type'] === 'Product' || (Array.isArray(x['@type']) && x['@type'].includes('Product'))));
        if (prod) {
          const img = Array.isArray(prod.image) ? prod.image.at(0) : (typeof prod.image === 'object' ? prod.image?.url : prod.image);
          const brand = typeof prod.brand === 'object' ? prod.brand?.name : prod.brand;
          return {
            titre: prod.name || '',
            auteur_marque: brand || '',
            editeur: brand || '',
            code_barre: prod.sku || prod.mpn || prod.gtin13 || '',
            photo_url: img || '',
            notes: prod.description || ''
          };
        }
      } catch (e) {}
    }
    return null;
  }

  function detectEscoffierSize(text, ref = '') {
    const mCol = String(text || '').match(/(?:Collection\s*)?(7\s*cm\s*brut|2\s*cm|5\s*cm|7\s*cm|9\s*cm|les\s*na[ïi]fs)/i);
    if (mCol) {
      const val = mCol.at(1).replace(/\s+/g, ' ').trim();
      return /na[ïi]fs/i.test(val) ? 'Collection Les Naïfs' : ('Collection ' + val.toLowerCase());
    }
    const r = String(ref || '').trim().toUpperCase();
    if (/^7\d{3}$/.test(r)) return 'Collection 7 cm';
    if (/^5\d{3}$/.test(r)) return 'Collection 5 cm';
    if (/^9\d{3}$/.test(r)) return 'Collection 9 cm';
    if (/^2\d{3}$/.test(r)) return 'Collection 2 cm';
    if (/^N[A-Z0-9]+$/.test(r)) return 'Collection Les Naïfs';
    return '';
  }

  function parseEscoffierTitle(raw, ref = '') {
    const clean = String(raw || '').split('|').at(0).trim();
    const mSize = clean.match(/[-–]\s*(7\s*cm\s*brut|2\s*cm|5\s*cm|7\s*cm|9\s*cm|les\s*na[ïi]fs)/i);
    if (mSize) {
      const nom = clean.slice(0, mSize.index).trim();
      return { titre: nom || clean, serie: detectEscoffierSize(mSize.at(1), ref) };
    }
    return { titre: clean, serie: detectEscoffierSize(clean, ref) };
  }

  async function searchEscoffier(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    const host = ['www', 'escoffier', 'fr'].join('.');
    if (/^https?:\/\//i.test(q)) {
      const item = await scrapeProductUrl(q, 'santon');
      return item ? [item] : [];
    }

    ScannerModule.setStatus('Recherche Santons Escoffier "' + q + '"...', 'searching');
    const searchUrl = 'https://www.' + host + '/catalogsearch/result/?q=' + encodeURIComponent(q);
    const html = await fetchHtmlViaSupabaseProxy(searchUrl);
    if (!html) return [];

    const doc = new DOMParser().parseFromString(html, 'text/html');
    // Si Magento redirige directement vers la fiche produit
    const ogType = doc.querySelector('meta[property="og:type"]')?.getAttribute('content') || '';
    if (ogType === 'product' || doc.querySelector('.product-info-main')) {
      const one = parseProductDocument(doc, searchUrl, 'santon', q);
      return one ? [one] : [];
    }

    // Sinon extraire les cartes produits de la page de résultats
    const cards = Array.from(doc.querySelectorAll('.product-item, li.item.product'));
    const results = [];
    for (const card of cards.slice(0, 6)) {
      const linkEl = card.querySelector('a.product-item-link, .product-item-name a');
      const imgEl = card.querySelector('img.product-image-photo, img');
      const refMatch = card.textContent.match(/Ref\s*:\s*([A-Za-z0-9-]+)/i);
      const rawName = linkEl?.textContent?.trim() || '';
      if (!rawName) continue;
      const ref = refMatch ? refMatch.at(1).trim() : (/^\d{4}$/.test(q) ? q : '');
      const parsed = parseEscoffierTitle(rawName, ref);
      let imgUrl = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || '';
      if (imgUrl && !/^https?:\/\//i.test(imgUrl)) imgUrl = 'https://www.' + host + imgUrl;
      results.push({
        source: 'Santons Escoffier',
        titre: parsed.titre,
        serie: parsed.serie,
        numero: ref,
        auteur_marque: 'Santons Escoffier',
        editeur: 'Santons Escoffier',
        annee: '',
        code_barre: ref,
        photo_url: imgUrl,
        notes: ''
      });
    }

    // Si on a cherché une référence précise (ex. 7131) et trouvé la fiche, charger sa description complète
    if (results.length > 0 && /^\d{4}$/.test(q)) {
      const exactIdx = results.findIndex(r => r.numero === q);
      const targetIdx = exactIdx >= 0 ? exactIdx : 0;
      const cardLink = cards.at(targetIdx)?.querySelector('a.product-item-link, .product-item-name a')?.getAttribute('href');
      if (cardLink) {
        try {
          const full = await scrapeProductUrl(cardLink, 'santon');
          if (full && full.titre) {
            full.numero = full.numero || results.at(targetIdx).numero;
            full.code_barre = full.code_barre || results.at(targetIdx).code_barre;
            full.serie = full.serie || results.at(targetIdx).serie;
            results[targetIdx] = full;
            if (targetIdx > 0) {
              const [picked] = results.splice(targetIdx, 1);
              results.unshift(picked);
            }
          }
        } catch (e) {}
      }
    }
    return results;
  }

  function parseProductDocument(doc, cleanUrl, category, fallbackRef = '') {
    const jsonLd = extractFromJsonLd(doc) || {};
    const getMeta = (sel) => doc.querySelector(sel)?.getAttribute('content')?.trim() || '';
    const ogTitle = getMeta('meta[property="og:title"]') || doc.querySelector('h1')?.textContent?.trim() || doc.title || '';
    const ogImage = getMeta('meta[property="og:image"]') || doc.querySelector('img.gallery-placeholder__image, img[src*="catalog/product"]')?.getAttribute('src') || '';
    const ogDesc = getMeta('meta[property="og:description"]') || doc.querySelector('.product.attribute.description .value')?.textContent?.trim() || getMeta('meta[name="description"]') || '';
    const skuText = doc.querySelector('.product.attribute.sku .value')?.textContent?.trim() || '';

    let absImg = jsonLd.photo_url || ogImage;
    if (absImg && !/^https?:\/\//i.test(absImg)) {
      try { absImg = new URL(absImg, cleanUrl).href; } catch (e) {}
    }

    const isEscoffier = /escoffier\.fr/i.test(cleanUrl);
    
    const parsed = isEscoffier ? parseEscoffierTitle(jsonLd.titre || ogTitle, ref) : { titre: (jsonLd.titre || ogTitle).split('|').at(0).split(' - ').at(0).trim(), serie: '' };
    const yearMatch = (parsed.titre + ' ' + ogDesc).match(/\b(19\d{2}|20\d{2})\b/);
    const scaleMatch = (category === 'vehicule' || category === 'paris-dakar') ? (parsed.titre + ' ' + ogDesc).match(/\b1\s*[:/]\s*(12|18|24|32|43|50|64|87)\b/) : null;
    const sizeMatch = category === 'santon' ? (parsed.titre + ' ' + ogDesc).match(/\b(\d{1,2})\s*cm\b/i) : null;

    const crumbText = doc.querySelector('.breadcrumbs')?.textContent || '';
    let serie = parsed.serie || (isEscoffier ? detectEscoffierSize(crumbText + ' ' + ogDesc, ref) : '');
    if (!serie && scaleMatch) serie = 'Échelle 1/' + scaleMatch.at(1);
    else if (!serie && sizeMatch) serie = 'Collection ' + sizeMatch.at(1) + ' cm';

    
    const siteName = isEscoffier ? 'Santons Escoffier' : (getMeta('meta[property="og:site_name"]') || new URL(cleanUrl).hostname.replace(/^www\./, '').split('.').at(0));
    const brand = isEscoffier ? 'Santons Escoffier' : (jsonLd.auteur_marque || (siteName.charAt(0).toUpperCase() + siteName.slice(1)));

    return {
      source: isEscoffier ? 'Santons Escoffier' : 'Lien Web',
      titre: parsed.titre,
      serie,
      numero: ref,
      auteur_marque: brand,
      editeur: jsonLd.editeur || brand,
      annee: yearMatch ? yearMatch.at(0) : '',
      code_barre: ref,
      photo_url: absImg,
      notes: (jsonLd.notes || ogDesc).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400)
    };
  }

  async function scrapeProductUrl(url, category = 'santon') {
    const cleanUrl = String(url || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl)) throw new Error('URL invalide (doit commencer par https://www.)');
    ScannerModule.setStatus('Extraction des données depuis le lien...', 'searching');
    const html = await fetchHtmlViaSupabaseProxy(cleanUrl);
    if (!html) throw new Error('Impossible de récupérer la page via le proxy Supabase.');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return parseProductDocument(doc, cleanUrl, category);
  }

  async function searchDakarPhotos(q) {
    q = String(q || "").trim();
    if (!q) return [];
    const r = [];
    const bad = /(logo|icon|flag|map|carte|svg|commons-logo|wikidata|symbol)/i;
    const words = q.replace(/Paris Dakar/gi, "Dakar").replace(/Trucks/gi, "").replace(/\b(19|20)\d{2}\b/g, "").replace(/\s+/g, " ").trim();
    const parts = words.split(" ").filter(Boolean);
    const queries = [words];
    if (parts.length > 2) queries.push(parts + " Dakar");

    for (const query of queries) {
      if (r.length >= 9) break;
      try {
        const ov = "https://api.openverse.org/v1/images/?q=" + encodeURIComponent(query) + "&page_size=12";
        const res = await fetch(ov);
        if (res.ok) {
          const data = await res.json();
          for (const it of (data?.results || [])) {
            const u = it?.thumbnail || it?.url;
            if (u && !bad.test(u) && !r.includes(u) && r.length < 9) r.push(u);
          }
        }
      } catch (e) {}
      if (r.length < 6) {
        try {
          const wm = "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=" + encodeURIComponent("filetype:bitmap " + query) + "&gsrnamespace=6&gsrlimit=10&prop=imageinfo&iiprop=url&iiurlwidth=400&format=json&origin=*";
          const res2 = await fetch(wm);
          if (res2.ok) {
            const d2 = await res2.json();
            for (const p of Object.values(d2?.query?.pages || {})) {
              const u = p?.imageinfo?.at(0)?.thumburl || p?.imageinfo?.at(0)?.url;
              if (u && !bad.test(u) && !r.includes(u) && r.length < 9) r.push(u);
            }
          }
        } catch (e) {}
      }
    }
    return r.slice(0, 9);
  }
  return { scrapeProductUrl, searchEscoffier, searchDakarPhotos };
})();
