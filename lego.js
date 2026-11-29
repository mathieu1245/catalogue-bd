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

  function parseBricksetPage(html, fallbackNum, fallbackBarcode) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';

    if (!ogTitle || /brickset home|sets \| brickset/i.test(ogTitle)) return null;

    const meta = {};
    for (const dt of Array.from(doc.querySelectorAll('dt'))) {
      const k = dt.textContent.trim().toLowerCase();
      const v = dt.nextElementSibling?.textContent?.trim() || '';
      if (k && v) meta[k] = v;
    }

    const numMatch = ogTitle.match(/^(\d{4,6})(?:-\d+)?\s*:\s*(.+)$/);
    const setNum = (meta['set number'] || '').replace(/-\d+$/, '') || (numMatch ? numMatch.at(1) : fallbackNum);
    const rawName = meta['name'] || (numMatch ? numMatch.at(2) : ogTitle);
    const cleanTitle = rawName.replace(/\s*\|\s*Brickset.*$/i, '').trim();

    const theme = meta['theme'] || doc.querySelector('a[href^="/sets/theme-"]')?.textContent?.trim() || '';
    const subtheme = meta['subtheme'] || '';
    const year = (meta['year released'] || ogDesc.match(/\b(19\d{2}|20\d{2})\b/)?.at(0) || '').slice(0, 4);
    const piecesRaw = (meta['pieces'] || ogDesc.match(/(\d+)\s*pieces/i)?.at(1) || '').replace(/[^0-9]/g, '');
    const ean = (meta['ean'] || html.match(/\b(570201\d{7}|673419\d{6})\b/)?.at(0) || fallbackBarcode || '');

    const imgHost = ['images', 'brickset', 'com'].join('.');
    const fullCode = setNum ? (setNum + '-1') : '';
    const notesParts = [];
    if (piecesRaw) notesParts.push(piecesRaw + ' pièces');
    if (subtheme) notesParts.push('Sous-thème : ' + subtheme);

    return {
      source: 'Brickset',
      titre: cleanTitle || ('Set LEGO ' + setNum),
      serie: theme,
      numero: setNum,
      auteur_marque: subtheme ? (theme + ' - ' + subtheme) : (theme || 'LEGO'),
      editeur: 'LEGO',
      annee: year,
      code_barre: ean,
      photo_url: ogImage || (fullCode ? ('https://' + imgHost + '/sets/images/' + fullCode + '.jpg') : ''),
      notes: notesParts.join(' • ')
    };
  }

  async function searchBrickset(query) {
    const clean = String(query || '').trim();
    if (!clean) return [];
    ScannerModule.setStatus('Recherche Brickset pour "' + clean + '"...', 'searching');

    const host = ['brickset', 'com'].join('.');
    const isBarcode = /^\d{12,13}$/.test(clean);
    const isSetNum = /^\d{4,6}(?:-\d+)?$/.test(clean);

    if (isSetNum) {
      const setFull = clean.includes('-') ? clean : (clean + '-1');
      const html = await fetchViaSupabaseProxy('https://' + host + '/sets/' + encodeURIComponent(setFull));
      if (html) {
        const item = parseBricksetPage(html, clean.replace(/-\d+$/, ''), '');
        if (item) return [item];
      }
      return [];
    }

    const searchHtml = await fetchViaSupabaseProxy('https://' + host + '/sets?query=' + encodeURIComponent(clean));
    if (!searchHtml) return [];

    const direct = parseBricksetPage(searchHtml, '', isBarcode ? clean : '');
    if (direct) return [direct];

    // Extraction des sets correspondants si la page renvoie une liste de résultats
    const doc = new DOMParser().parseFromString(searchHtml, 'text/html');
    const links = Array.from(doc.querySelectorAll('a[href*="/sets/"]'));
    const setNums = [];
    for (const a of links) {
      const m = a.getAttribute('href')?.match(/\/sets\/(\d{4,6})-\d+/);
      if (m && !setNums.includes(m.at(1))) setNums.push(m.at(1));
      if (setNums.length >= 5) break;
    }
    if (!setNums.length) return [];

    const pages = await Promise.all(
      setNums.map(n => fetchViaSupabaseProxy('https://' + host + '/sets/' + n + '-1'))
    );
    return pages
      .map((h, i) => h ? parseBricksetPage(h, setNums.at(i), isBarcode ? clean : '') : null)
      .filter(Boolean);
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
