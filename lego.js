window.LegoModule = (() => {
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

  async function fetchLegoFrTitle(setNum) {
    if (!setNum) return null;
    const h = ['www', 'lego', 'com'].join('.');
    const html = await fetchViaSupabaseProxy('https://' + h + '/fr-fr/product/' + encodeURIComponent(setNum));
    if (!html) return null;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const clean = ogTitle.replace(/\s*\|\s*Boutique LEGO.*$/i, '').replace(new RegExp('^' + setNum + '\s*[-:]?\s*'), '').trim();
    if (!clean || /page introuvable|not found|lego\.com/i.test(clean)) return null;
    return { titre: clean, photo_url: ogImage };
  }

  async function fetchFromBrickset(query, isBarcode) {
    const host = ['brickset', 'com'].join('.');
    const imgHost = ['images', 'brickset', 'com'].join('.');
    const baseNum = query.replace(/-\d+$/, '');
    const setFull = query.includes('-') ? query : (query + '-1');
    const targetUrl = isBarcode
      ? ('https://' + host + '/sets?query=' + encodeURIComponent(query))
      : ('https://' + host + '/sets/' + encodeURIComponent(setFull));

    const html = await fetchViaSupabaseProxy(targetUrl);
    if (!html) return null;

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';

    if (!ogTitle || /brickset home|sets \| brickset/i.test(ogTitle)) {
      // Si recherche par code-barres renvoie une liste de sets, extraire le premier lien /sets/XXXXX-1
      const firstLink = doc.querySelector('a[href*="/sets/"]');
      const mHref = firstLink?.getAttribute('href')?.match(/\/sets\/(\d{4,6})-\d+/);
      if (isBarcode && mHref) return await fetchFromBrickset(mHref.at(1), false);
      return null;
    }

    const numMatch = ogTitle.match(/^(\d{4,6})(?:-\d+)?\s*:\s*(.+)$/);
    const setNum = numMatch ? numMatch.at(1) : (isBarcode ? '' : baseNum);
    const rawName = numMatch ? numMatch.at(2) : ogTitle;
    const cleanTitle = rawName.replace(/\s*\|\s*Brickset.*$/i, '').trim();

    let theme = '';
    for (const dt of Array.from(doc.querySelectorAll('dt'))) {
      if (dt.textContent.trim().toLowerCase() === 'theme') {
        theme = dt.nextElementSibling?.textContent?.trim() || '';
        break;
      }
    }
    if (!theme) {
      const tLink = doc.querySelector('a[href^="/sets/theme-"]');
      if (tLink) theme = tLink.textContent.trim();
    }

    const yearMatch = ogDesc.match(/\b(19\d{2}|20\d{2})\b/);
    const piecesMatch = ogDesc.match(/(\d+)\s*pieces/i);
    const eanMatch = html.match(/\b(570201\d{7}|673419\d{6})\b/);
    const fullCode = setNum ? (setNum + '-1') : setFull;

    return {
      source: 'Brickset',
      titre: cleanTitle,
      serie: theme,
      numero: setNum,
      auteur_marque: theme || 'LEGO',
      editeur: 'LEGO',
      annee: yearMatch ? yearMatch.at(0) : '',
      code_barre: isBarcode ? query : (eanMatch ? eanMatch.at(0) : ''),
      photo_url: ogImage || (setNum ? ('https://' + imgHost + '/sets/images/' + fullCode + '.jpg') : ''),
      notes: piecesMatch ? (piecesMatch.at(1) + ' pièces') : ''
    };
  }

  async function fetchFromRebrickable(setNum) {
    if (!setNum) return null;
    const host = ['rebrickable', 'com'].join('.');
    const setFull = setNum.includes('-') ? setNum : (setNum + '-1');
    const html = await fetchViaSupabaseProxy('https://' + host + '/sets/' + encodeURIComponent(setFull) + '/');
    if (!html) return null;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
    if (!ogTitle || /not found|rebrickable/i.test(ogTitle) && ogTitle.length < 15) return null;

    const cleanTitle = ogTitle.replace(/^LEGO\s+Set\s+[\d-]+\s*[-:]?\s*/i, '').replace(/\s*\|\s*Rebrickable.*$/i, '').trim();
    const yearMatch = ogDesc.match(/\b(19\d{2}|20\d{2})\b/);
    const piecesMatch = ogDesc.match(/(\d+)\s*parts/i);
    return {
      source: 'Rebrickable',
      titre: cleanTitle,
      serie: '',
      numero: setNum.replace(/-\d+$/, ''),
      auteur_marque: 'LEGO',
      editeur: 'LEGO',
      annee: yearMatch ? yearMatch.at(0) : '',
      code_barre: '',
      photo_url: ogImage || '',
      notes: piecesMatch ? (piecesMatch.at(1) + ' pièces') : ''
    };
  }

  async function searchBrickset(query) {
    const clean = String(query || '').trim();
    if (!clean) return [];
    ScannerModule.setStatus('Recherche Brickset + Rebrickable pour "' + clean + '"...', 'searching');

    const isBarcode = /^\d{12,13}$/.test(clean);
    const bs = await fetchFromBrickset(clean, isBarcode);
    const setNum = bs?.numero || (!isBarcode ? clean.replace(/-\d+$/, '') : '');

    const [rb, fr] = await Promise.all([
      setNum ? fetchFromRebrickable(setNum) : Promise.resolve(null),
      setNum ? fetchLegoFrTitle(setNum) : Promise.resolve(null)
    ]);

    const base = bs || rb;
    if (!base && !fr) return [];

    const merged = {
      source: [fr ? 'LEGO FR' : '', bs ? 'Brickset' : '', rb ? 'Rebrickable' : ''].filter(Boolean).join(' + '),
      titre: fr?.titre || base?.titre || ('Set LEGO ' + setNum),
      serie: base?.serie || '',
      numero: setNum,
      auteur_marque: base?.serie || 'LEGO',
      editeur: 'LEGO',
      annee: base?.annee || '',
      code_barre: isBarcode ? clean : (base?.code_barre || ''),
      photo_url: base?.photo_url || fr?.photo_url || '',
      notes: base?.notes || ''
    };
    return [merged];
  }

  async function extractSetNumberFromPhoto(file, onFound) {
    if (typeof Tesseract === 'undefined') {
      ScannerModule.setStatus('OCR non chargé. Saisissez le numéro de set manuellement.', 'error');
      return;
    }
    ScannerModule.setStatus('Lecture du numéro de set sur la photo...', 'searching');
    try {
      const { data: { text } } = await Tesseract.recognize(file, 'eng');
      const m5 = text.match(/\b\d{5}\b/);
      const mAny = text.match(/\b\d{4,6}\b/);
      const detected = m5 ? m5.at(0) : (mAny ? mAny.at(0) : null);
      if (detected) {
        ScannerModule.setStatus('Numéro de set détecté : ' + detected, 'success');
        onFound(detected);
      } else {
        ScannerModule.setStatus('Numéro non lisible sur la photo. Saisissez-le manuellement.', 'error');
      }
    } catch (e) {
      ScannerModule.setStatus('Impossible de lire la photo.', 'error');
    }
  }

  return { searchBrickset, extractSetNumberFromPhoto };
})();
