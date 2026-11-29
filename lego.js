window.LegoModule = (() => {
  async function searchBrickset(query) {
    const clean = String(query || '').trim();
    if (!clean) return [];

    ScannerModule.setStatus(`Recherche LEGO pour "${clean}"...`, 'searching');

    const isBarcode = /^\d{12,13}$/.test(clean);
    const setFull = clean.includes('-') ? clean : `${clean}-1`;

    // 1. Essai via API Brickset v3 (si CORS autorisé)
    const apiKey = window.APP_CONFIG?.BRICKSET_API_KEY;
    if (apiKey) {
      try {
        const paramsObj = isBarcode ? { extendedData: 1, query: clean } : { setNumber: setFull };
        const formBody = new URLSearchParams({
          apiKey: apiKey,
          userHash: '',
          params: JSON.stringify(paramsObj)
        });
        const res = await fetch('https://brickset.com', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody.toString()
        });
        if (res.ok) {
          const data = await res.json();
          if (data.status === 'success' && data.sets && data.sets.length > 0) {
            return data.sets.map((s) => ({
              source: 'Brickset',
              titre: s.name || `Set LEGO ${s.number}`,
              serie: s.theme || '',
              numero: s.number || clean.replace('-1', ''),
              auteur_marque: s.subtheme ? `${s.theme} - ${s.subtheme}` : (s.theme || 'LEGO'),
              editeur: 'LEGO',
              annee: s.year ? String(s.year) : '',
              code_barre: s.barcode?.EAN || s.barcode?.UPC || (isBarcode ? clean : ''),
              photo_url: s.image?.imageURL || s.image?.thumbnailURL || '',
              notes: s.pieces ? `${s.pieces} pièces` : ''
            }));
          }
        }
      } catch (e) {
        console.warn('API directe Brickset bloquée (CORS), bascule sur fiche Brickset...', e);
      }
    }

    // 2. Repli fiable via proxy CORS sur la fiche publique Brickset
    try {
      const targetUrl = isBarcode
        ? `https://brickset.com{encodeURIComponent(clean)}`
        : `https://brickset.com{encodeURIComponent(setFull)}`;
      const res = await fetch(`https://allorigins.win{encodeURIComponent(targetUrl)}`);
      const data = await res.json();
      if (!data || !data.contents) return [];

      const doc = new DOMParser().parseFromString(data.contents, 'text/html');
      const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
      const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
      const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';

      if (!ogTitle || ogTitle.toLowerCase().includes('brickset home') || ogTitle.toLowerCase().includes('sets | brickset')) {
        return [];
      }

      const cleanTitle = ogTitle.replace(/^[\d-]+:\s*/, '').replace(/\s*\|\s*Brickset.*$/i, '').trim();
      const yearMatch = ogDesc.match(/\b(19\d{2}|20\d{2})\b/);
      const piecesMatch = ogDesc.match(/(\d+)\s*pieces/i);

      return [{
        source: 'Brickset',
        titre: cleanTitle || `Set LEGO ${clean}`,
        serie: '',
        numero: clean.replace('-1', ''),
        auteur_marque: 'LEGO',
        editeur: 'LEGO',
        annee: yearMatch ? yearMatch[1] : '',
        code_barre: isBarcode ? clean : '',
        photo_url: ogImage || `https://brickset.com{setFull}.jpg`,
        notes: piecesMatch ? `${piecesMatch[1]} pièces` : ogDesc
      }];
    } catch (e) {
      console.warn('Erreur repli Brickset:', e);
      return [];
    }
  }

  async function extractSetNumberFromPhoto(file, onFound) {
    if (typeof Tesseract === 'undefined') {
      ScannerModule.setStatus('OCR non chargé. Saisissez le numéro de set manuellement.', 'error');
      return;
    }
    ScannerModule.setStatus('Lecture du numéro de set sur la photo (OCR)...', 'searching');
    try {
      const { data: { text } } = await Tesseract.recognize(file, 'eng');
      const fiveDigits = text.match(/\b\d{5}\b/);
      const otherDigits = text.match(/\b\d{4,6}\b/);
      const detected = fiveDigits ? fiveDigits[0] : (otherDigits ? otherDigits[0] : null);

      if (detected) {
        ScannerModule.setStatus(`Numéro de set détecté : ${detected}`, 'success');
        onFound(detected);
      } else {
        ScannerModule.setStatus('Numéro non lisible sur la photo. Saisissez-le ci-dessous.', 'error');
      }
    } catch (e) {
      ScannerModule.setStatus('Impossible de lire la photo. Saisissez le numéro manuellement.', 'error');
    }
  }

  return { searchBrickset, extractSetNumberFromPhoto };
})();
