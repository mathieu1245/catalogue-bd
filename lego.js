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

  async function translateToFrench(enTitle) {
    if (!enTitle) return '';
    try {
      const h = ['api', 'mymemory', 'translated', 'net'].join('.');
      const res = await fetch('https://' + h + '/get?q=' + encodeURIComponent(enTitle) + '&langpair=en|fr');
      if (res.ok) {
        const j = await res.json();
        const tr = j?.responseData?.translatedText || '';
        if (tr && !/MYMEMORY WARNING/i.test(tr)) return tr;
      }
    } catch (e) {}
    return enTitle;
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
    if (!setNum || !cleanTitle) return null;

    const theme = meta['theme'] || doc.querySelector('a[href^="/sets/theme-"]')?.textContent?.trim() || '';
    const subtheme = meta['subtheme'] || '';
    const year = (meta['year released'] || ogDesc.match(/\b(19\d{2}|20\d{2})\b/)?.at(0) || '').slice(0, 4);
    const piecesRaw = (meta['pieces'] || ogDesc.match(/(\d+)\s*pieces/i)?.at(1) || '').replace(/[^0-9]/g, '');
    const ean = (meta['ean'] || html.match(/\b(570201\d{7}|673419\d{6})\b/)?.at(0) || fallbackBarcode || '');

    const imgHost = ['images', 'brickset', 'com'].join('.');
    const notesParts = [];
    if (piecesRaw) notesParts.push(piecesRaw + ' pièces');
    if (subtheme) notesParts.push('Sous-thème : ' + subtheme);

    return {
      source: 'Brickset',
      titre: cleanTitle,
      serie: theme,
      numero: setNum,
      auteur_marque: piecesRaw ? (piecesRaw + ' pièces') : '',
      editeur: 'LEGO',
      annee: year,
      code_barre: ean,
      photo_url: ogImage || ('https://' + imgHost + '/sets/images/' + setNum + '-1.jpg'),
      notes: subtheme ? ('Sous-thème : ' + subtheme) : ''
    };
  }

  async function resolveSetNumberFromBarcode(ean) {
    // 1. Open Products Facts (base ouverte EAN sans blocage CORS)
    try {
      const opfHost = ['world', 'openproductsfacts', 'org'].join('.');
      const rOpf = await fetch('https://' + opfHost + '/api/v2/product/' + encodeURIComponent(ean) + '.json');
      if (rOpf.ok) {
        const j = await rOpf.json();
        const pName = j?.product?.product_name || j?.product?.generic_name || '';
        const mNum = pName.match(/\b(\d{4,6})\b/);
        if (mNum) return mNum.at(1);
      }
    } catch (e) {}
    // 2. Recherche sur Brickset via proxy Supabase
    const host = ['brickset', 'com'].join('.');
    const h1 = await fetchViaSupabaseProxy('https://' + host + '/sets?query=' + encodeURIComponent(ean));
    if (h1) {
      const m1 = h1.match(/\/sets\/(\d{4,6})-\d+/);
      if (m1) return m1.at(1);
    }
    return null;
  }

  async function searchBrickset(query) {
    const clean = String(query || '').trim();
    if (!clean) return [];
    ScannerModule.setStatus('Recherche LEGO pour "' + clean + '"...', 'searching');

    const host = ['brickset', 'com'].join('.');
    const isBarcode = /^\d{12,13}$/.test(clean);
    const isSetNum = /^\d{4,6}(?:-\d+)?$/.test(clean);

    let targetSetNum = isSetNum ? clean.replace(/-\d+$/, '') : null;
    if (isBarcode) {
      targetSetNum = await resolveSetNumberFromBarcode(clean);
      if (!targetSetNum) {
        return [{
          source: 'Code-barres',
          titre: '',
          serie: '',
          numero: '',
          auteur_marque: '',
          editeur: 'LEGO',
          annee: '',
          code_barre: clean,
          photo_url: '',
          notes: ''
        }];
      }
    }

    if (targetSetNum) {
      const html = await fetchViaSupabaseProxy('https://' + host + '/sets/' + encodeURIComponent(targetSetNum + '-1'));
      if (!html) return [];
      const item = parseBricksetPage(html, targetSetNum, isBarcode ? clean : '');
      if (!item) return [];
      item.titre = await translateToFrench(item.titre);
      return [item];
    }

    const searchHtml = await fetchViaSupabaseProxy('https://' + host + '/sets?query=' + encodeURIComponent(clean));
    if (!searchHtml) return [];
    const doc = new DOMParser().parseFromString(searchHtml, 'text/html');
    const links = Array.from(doc.querySelectorAll('a[href*="/sets/"]'));
    const setNums = [];
    for (const a of links) {
      const m = a.getAttribute('href')?.match(/\/sets\/(\d{4,6})-\d+/);
      if (m && !setNums.includes(m.at(1))) setNums.push(m.at(1));
      if (setNums.length >= 5) break;
    }
    if (!setNums.length) return [];

    const pages = await Promise.all(setNums.map(n => fetchViaSupabaseProxy('https://' + host + '/sets/' + n + '-1')));
    const items = pages.map((h, i) => h ? parseBricksetPage(h, setNums.at(i), '') : null).filter(Boolean);
    for (const it of items) { it.titre = await translateToFrench(it.titre); }
    return items;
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
