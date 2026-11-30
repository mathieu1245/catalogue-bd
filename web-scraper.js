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

  async function scrapeProductUrl(url, category = 'santon') {
    const cleanUrl = String(url || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl)) throw new Error('URL invalide (doit commencer par https://)');

    ScannerModule.setStatus('Extraction des données depuis le lien...', 'searching');
    const html = await fetchHtmlViaSupabaseProxy(cleanUrl);
    if (!html) throw new Error('Impossible de récupérer la page via le proxy Supabase.');

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const jsonLd = extractFromJsonLd(doc) || {};

    const getMeta = (sel) => doc.querySelector(sel)?.getAttribute('content')?.trim() || '';
    const ogTitle = getMeta('meta[property="og:title"]') || doc.querySelector('h1')?.textContent?.trim() || doc.title || '';
    const ogImage = getMeta('meta[property="og:image"]') || doc.querySelector('img[src*="product"], img[src*="produit"], .product-image img')?.getAttribute('src') || '';
    const ogDesc = getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]') || '';
    const siteName = getMeta('meta[property="og:site_name"]') || new URL(cleanUrl).hostname.replace(/^www\./, '').split('.').at(0);

    let absImg = jsonLd.photo_url || ogImage;
    if (absImg && !/^https?:\/\//i.test(absImg)) {
      try { absImg = new URL(absImg, cleanUrl).href; } catch (e) {}
    }

    const rawTitle = (jsonLd.titre || ogTitle).split('|').at(0).split(' - ').at(0).trim();
    const yearMatch = (rawTitle + ' ' + ogDesc).match(/\b(19\d{2}|20\d{2})\b/);
    const scaleMatch = category === 'vehicule' ? (rawTitle + ' ' + ogDesc).match(/\b1\s*[:/]\s*(12|18|24|32|43|50|64|87)\b/) : null;
    const sizeMatch = category === 'santon' ? (rawTitle + ' ' + ogDesc).match(/\b(\d{1,2})\s*cm\b/i) : null;

    let serie = '';
    if (scaleMatch) serie = 'Échelle 1/' + scaleMatch.at(1);
    else if (sizeMatch) serie = 'Taille ' + sizeMatch.at(1) + ' cm';

    const brand = jsonLd.auteur_marque || (siteName ? (siteName.charAt(0).toUpperCase() + siteName.slice(1)) : '');

    return {
      source: 'Lien Web',
      titre: rawTitle,
      serie,
      numero: jsonLd.code_barre || '',
      auteur_marque: brand,
      editeur: jsonLd.editeur || brand,
      annee: yearMatch ? yearMatch.at(0) : '',
      code_barre: jsonLd.code_barre || '',
      photo_url: absImg,
      notes: (jsonLd.notes || ogDesc).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400)
    };
  }

  return { scrapeProductUrl };
})();
