window.ScannerModule = (() => {
  let stream = null, scanTimer = null, ocrTimer = null, isRunning = false, barcodeBusy = false;
  let lastBar = '', barCount = 0, lastOcr = '', ocrCount = 0;

  function setStatus(msg, type = 'searching') {
    const el = document.getElementById('scan-status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'scan-status ' + type;
  }

  function isValidEan13(code) {
    if (!/^\d{13}$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const d = Number(code.charAt(i));
      sum += (i % 2 === 0) ? d : d * 3;
    }
    return ((10 - (sum % 10)) % 10) === Number(code.charAt(12));
  }

  function isValidIsbn10(code) {
    if (!/^\d{9}[\dX]$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(code.charAt(i)) * (10 - i);
    const last = code.charAt(9) === 'X' ? 10 : Number(code.charAt(9));
    return (sum + last) % 11 === 0;
  }

  function isValidIssn8(code) {
    if (!/^\d{7}[\dX]$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += Number(code.charAt(i)) * (8 - i);
    const last = code.charAt(7) === 'X' ? 10 : Number(code.charAt(7));
    return (sum + last) % 11 === 0;
  }

  function isValidUpc12(code) {
    if (!/^\d{12}$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 11; i++) sum += Number(code.charAt(i)) * (i % 2 === 0 ? 3 : 1);
    return ((10 - (sum % 10)) % 10) === Number(code.charAt(11));
  }

  function isValidUpc12(code) {
    if (!/^\d{12}$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 11; i++) sum += Number(code.charAt(i)) * (i % 2 === 0 ? 3 : 1);
    return ((10 - (sum % 10)) % 10) === Number(code.charAt(11));
  }

  function isValidBarcode(code, mode) {
    const c = String(code || '').trim();
    if (mode === 'bd') return isValidEan13(c);
    if (mode === 'lego') return isValidEan13(c) || isValidUpc12(c);
    return /^\d{12,13}$/.test(c);
  }

  function extractCode(text, mode) {
    const raw = String(text || '').toUpperCase();
    const norm = raw.replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/[^0-9X]/g, '');
    if (mode === 'bd') {
      // 1. ISBN-13 (978 ou 979) avec clé valide
      const m13 = norm.match(/97[89]\d{10}/g);
      if (m13) {
        for (const cand of m13) { if (isValidEan13(cand)) return cand; }
      }
      // 2. ISBN-10 français (commençant par 2) ou précédé de ISBN avec clé modulo 11 valide
      const m10All = norm.match(/2\d{8}[\dX]/g);
      if (m10All) {
        for (const cand of m10All) { if (isValidIsbn10(cand)) return cand; }
      }
      const isbnTag = raw.match(/ISBN[\s:.-]*([0-9OIl|\s-]{9,17}[0-9X])/);
      if (isbnTag) {
        const cleanTag = isbnTag.at(1).replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/[^0-9X]/g, '');
        if (cleanTag.length === 13 && isValidEan13(cleanTag)) return cleanTag;
        if (cleanTag.length === 10 && isValidIsbn10(cleanTag)) return cleanTag;
      }
      // 3. ISSN (XXXX-XXXX ou 977...)
      const issnTag = raw.match(/ISSN[\s:.-]*([0-9OIl|\s-]{7,10}[0-9X])/);
      if (issnTag) {
        const cleanIssn = issnTag.at(1).replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/[^0-9X]/g, '');
        if (cleanIssn.length === 8 && isValidIssn8(cleanIssn)) return cleanIssn.slice(0, 4) + '-' + cleanIssn.slice(4);
      }
      const m977 = norm.match(/977\d{10}/g);
      if (m977) {
        for (const cand of m977) { if (isValidEan13(cand)) return cand; }
      }
    } else if (mode === 'lego') {
      const mEan = norm.match(/\d{12,13}/);
      if (mEan) return mEan.at(0);
      const mSet = raw.match(/\b\d{4,6}\b/);
      if (mSet) return mSet.at(0);
    }
    return null;
  }

  async function stopCamera() {
    isRunning = false; barcodeBusy = false;
    lastBar = ''; barCount = 0; lastOcr = ''; ocrCount = 0;
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (ocrTimer) { clearTimeout(ocrTimer); ocrTimer = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    const container = document.getElementById('reader-container');
    const btnStop = document.getElementById('btn-stop-scan');
    if (container) { container.innerHTML = ''; container.classList.remove('active'); }
    if (btnStop) btnStop.style.display = 'none';
  }
  async function startCamera(onDetected) {
    await stopCamera();
    const container = document.getElementById('reader-container');
    const btnStop = document.getElementById('btn-stop-scan');
    const mode = document.getElementById('item-categorie')?.value || 'bd';
    const labelOcr = mode === 'lego' ? '1. N. Set LEGO' : '1. N. ISBN / ISSN';
    container.innerHTML = '<div style="position:relative;width:100%;max-width:440px;margin:10px auto 0;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3;">' +
      '<video id="dual-scan-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;display:block;"></video>' +
      '<div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:14px;padding:12px;pointer-events:none;">' +
      '<div style="width:92%;height:26%;border:2.5px dashed #0a84ff;border-radius:8px;background:rgba(10,132,255,0.1);position:relative;"><span style="position:absolute;top:-18px;left:4px;background:#0a84ff;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">' + labelOcr + '</span></div>' +
      '<div style="width:92%;height:46%;border:2.5px solid #34c759;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);position:relative;"><span style="position:absolute;bottom:-18px;left:4px;background:#34c759;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">2. Code-barres (978/979)</span></div>' +
      '</div></div>';
    container.classList.add('active');
    btnStop.style.display = 'inline-block';
    setStatus('Démarrage caméra...', 'searching');

    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      } catch (e) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      const video = document.getElementById('dual-scan-video');
      video.srcObject = stream;
      await video.play();
      isRunning = true;
      setStatus('Cadrez l\'ISBN en haut (bleu) ou le code-barres 978 en bas (vert)...', 'searching');

      const handleMatch = async (code, origin) => {
        if (!isRunning || !code) return;
        await stopCamera();
        setStatus('Validé (' + origin + ') : ' + code, 'success');
        onDetected(String(code));
      };

      const barCanvas = document.createElement('canvas');
      const barCtx = barCanvas.getContext('2d', { willReadFrequently: true });
      let nativeDetector = null;
      if ('BarcodeDetector' in window) {
        try { nativeDetector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a'] }); } catch (e) {}
      }

      const checkBarCandidate = async (raw) => {
        const clean = String(raw || '').trim();
        if (!isValidBarcode(clean, mode)) return false;
        if (clean === lastBar) barCount++;
        else { lastBar = clean; barCount = 1; setStatus('Vérification code-barres : ' + clean + '...', 'searching'); }
        if (barCount >= 1) { await handleMatch(clean, 'code-barres'); return true; }
        return false;
      };

      scanTimer = setInterval(async () => {
        if (!isRunning || barcodeBusy || video.readyState < 2 || !video.videoWidth) return;
        barcodeBusy = true;
        try {
          const vw = video.videoWidth, vh = video.videoHeight;
          const targetW = 800;
          const targetH = Math.round(vh * (targetW / vw));
          barCanvas.width = targetW; barCanvas.height = targetH;
          barCtx.drawImage(video, 0, 0, targetW, targetH);
          const bImg = barCtx.getImageData(0, 0, targetW, targetH);
          const bd = bImg.data;
          for (let i = 0; i < bd.length; i += 4) {
            const g = 0.299 * bd.at(i) + 0.587 * bd.at(i + 1) + 0.114 * bd.at(i + 2);
            const c = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128));
            bd.fill(c, i, i + 3);
          }
          barCtx.putImageData(bImg, 0, 0);

          if (nativeDetector) {
            try {
              const res = await nativeDetector.detect(barCanvas);
              if (res && res.length && await checkBarCandidate(res.at(0).rawValue)) return;
            } catch (e) {}
          }
          if (window.Quagga && isRunning) {
            const dataUrl = barCanvas.toDataURL('image/png');
            await new Promise((resolve) => {
              window.Quagga.decodeSingle({
                src: dataUrl,
                numOfWorkers: 0,
                locate: true,
                locator: { patchSize: 'small', halfSample: false },
                inputStream: { size: targetW },
                decoder: { readers: ['ean_reader', 'upc_reader'] }
              }, async (result) => {
                if (result && result.codeResult && result.codeResult.code) {
                  await checkBarCandidate(result.codeResult.code);
                }
                resolve();
              });
            });
          }
        } finally { barcodeBusy = false; }
      }, 280);

      const ocrCanvas = document.createElement('canvas');
      const ocrCtx = ocrCanvas.getContext('2d', { willReadFrequently: true });
      const runOcrLoop = async () => {
        if (!isRunning) return;
        if (typeof Tesseract !== 'undefined' && video.readyState >= 2 && video.videoWidth) {
          try {
            const vw = video.videoWidth, vh = video.videoHeight;
            const sx = Math.floor(vw * 0.03), sy = Math.floor(vh * 0.08);
            const sw = Math.floor(vw * 0.94), sh = Math.floor(vh * 0.36);
            ocrCanvas.width = sw; ocrCanvas.height = sh;
            ocrCtx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
            const imgData = ocrCtx.getImageData(0, 0, sw, sh);
            const d = imgData.data;
            for (let i = 0; i < d.length; i += 4) {
              const lum = 0.299 * d.at(i) + 0.587 * d.at(i + 1) + 0.114 * d.at(i + 2);
              const c = Math.max(0, Math.min(255, (lum - 128) * 1.4 + 128));
              d.fill(c, i, i + 3);
            }
            ocrCtx.putImageData(imgData, 0, 0);
            const { data: { text } } = await Tesseract.recognize(ocrCanvas, 'eng');
            const prev = text.replace(/\s+/g, ' ').trim().slice(0, 32);
            if (prev && isRunning) setStatus('OCR : "' + prev + '"', 'searching');
            const found = extractCode(text, mode);
            if (found && isRunning) {
              if (found === lastOcr) ocrCount++;
              else { lastOcr = found; ocrCount = 1; setStatus('Vérification ISBN/ISSN : ' + found + '...', 'searching'); }
              if (ocrCount >= 1) { await handleMatch(found, mode === 'lego' ? 'OCR Set' : 'OCR ISBN/ISSN'); return; }
            }
          } catch (e) {}
        }
        if (isRunning) ocrTimer = setTimeout(runOcrLoop, 500);
      };
      ocrTimer = setTimeout(runOcrLoop, 300);
    } catch (err) {
      await stopCamera();
      setStatus('Caméra indisponible (' + (err.message || err) + '). Utilisez Photo.', 'error');
    }
  }

  async function scanFromFile(file, onDetected, onFallbackOcr) {
    if (!file) return;
    await stopCamera();
    const mode = document.getElementById('item-categorie')?.value || 'bd';
    setStatus('Analyse de la photo...', 'searching');
    if (typeof Tesseract !== 'undefined') {
      try {
        setStatus('Lecture ISBN / ISSN sur la photo...', 'searching');
        const { data: { text } } = await Tesseract.recognize(file, 'eng');
        const found = extractCode(text, mode);
        if (found) { setStatus('Numéro lu : ' + found, 'success'); onDetected(found); return; }
      } catch (e) {}
    }
    try {
      const qr = new Html5Qrcode('reader-hidden', { useBarCodeDetectorIfSupported: false, formatsToSupport: [Html5QrcodeSupportedFormats.EAN_13] });
      const txt = await qr.scanFile(file, false);
      qr.clear();
      if (txt && isValidBarcode(txt, mode)) { setStatus('Code-barres lu : ' + txt, 'success'); onDetected(txt); return; }
    } catch (e) {}
    if (typeof onFallbackOcr === 'function') onFallbackOcr(file);
    else setStatus('Aucun numéro ISBN/ISSN ni code-barres valide détecté sur la photo.', 'error');
  }

  return { startCamera, stopCamera, scanFromFile, setStatus };
})();
