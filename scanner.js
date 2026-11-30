window.ScannerModule = (() => {
  let stream = null, ocrTimer = null, zxingControls = null, isRunning = false;
  let ocrWorker = null, ocrWorkerReady = null;

  function getOcrWorker() {
    if (ocrWorkerReady) return ocrWorkerReady;
    if (typeof Tesseract === 'undefined') return Promise.resolve(null);
    ocrWorkerReady = (async () => {
      try {
        const w = await Tesseract.createWorker('eng');
        ocrWorker = w;
        return w;
      } catch (e) { return null; }
    })();
    return ocrWorkerReady;
  }

  function setStatus(msg, type = 'searching') {
    const el = document.getElementById('scan-status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'scan-status ' + type;
  }

  function isValidEan13(code) {
    if (!/^\d{13}$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(code.charAt(i)) * (i % 2 === 0 ? 1 : 3);
    return ((10 - (sum % 10)) % 10) === Number(code.charAt(12));
  }

  function isValidUpc12(code) {
    if (!/^\d{12}$/.test(code)) return false;
    let sum = 0;
    for (let i = 0; i < 11; i++) sum += Number(code.charAt(i)) * (i % 2 === 0 ? 3 : 1);
    return ((10 - (sum % 10)) % 10) === Number(code.charAt(11));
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
      const m13 = norm.match(/97\d{10}/g);
      if (m13) { for (const cand of m13) { if (isValidEan13(cand)) return cand; } }
      const m10All = norm.match(/2\d{8}[\dX]/g);
      if (m10All) { for (const cand of m10All) { if (isValidIsbn10(cand)) return cand; } }
      const isbnTag = raw.match(/ISBN[\s:.-]*([0-9OIl|\s-]{9,17}[0-9X])/);
      if (isbnTag) {
        const cleanTag = isbnTag.at(1).replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/[^0-9X]/g, '');
        if (cleanTag.length === 13 && isValidEan13(cleanTag)) return cleanTag;
        if (cleanTag.length === 10 && isValidIsbn10(cleanTag)) return cleanTag;
      }
      const issnTag = raw.match(/ISSN[\s:.-]*([0-9OIl|\s-]{7,10}[0-9X])/);
      if (issnTag) {
        const cleanIssn = issnTag.at(1).replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/[^0-9X]/g, '');
        if (cleanIssn.length === 8 && isValidIssn8(cleanIssn)) return cleanIssn.slice(0, 4) + '-' + cleanIssn.slice(4);
      }
    } else if (mode === 'lego' || mode === 'santon') {
      const m5 = raw.match(/\b\d{5}\b/);
      if (m5) return m5.at(0);
      const mSet = raw.match(/\b\d{4,6}\b/);
      if (mSet) return mSet.at(0);
    } else if (mode === 'santon') {
      const m4 = raw.match(/\b\d{4}\b/);
      if (m4) return m4.at(0);
    }
    return null;
  }

  async function stopCamera() {
    isRunning = false;
    if (zxingControls) { try { zxingControls.stop(); } catch (e) {} zxingControls = null; }
    if (ocrTimer) { clearTimeout(ocrTimer); ocrTimer = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    const container = document.getElementById('reader-container');
    const btnStop = document.getElementById('btn-stop-scan');
    if (container) { container.innerHTML = ''; container.classList.remove('active'); }
    if (btnStop) btnStop.style.display = 'none';
  }
  async function startCamera(onDetected) {
    await stopCamera();
    getOcrWorker();
    const container = document.getElementById('reader-container');
    const btnStop = document.getElementById('btn-stop-scan');
    const mode = document.getElementById('item-categorie')?.value || 'bd';
    const labelOcr = mode === 'lego' ? '1. N. Set LEGO (4-6 chiffres)' : (mode === 'santon' ? '1. Réf. Santon Escoffier (4 chiffres)' : '1. N. ISBN / ISSN');
    const overlayHtml = mode === 'santon'
      ? '<div style="width:92%;height:68%;border:2.5px dashed #0a84ff;border-radius:10px;background:rgba(10,132,255,0.12);box-shadow:0 0 0 9999px rgba(0,0,0,0.35);position:relative;"><span style="position:absolute;top:-20px;left:4px;background:#0a84ff;color:#fff;font-size:11px;font-weight:600;padding:2px 7px;border-radius:4px;">' + labelOcr + '</span></div>'
      : '<div style="width:92%;height:28%;border:2.5px dashed #0a84ff;border-radius:8px;background:rgba(10,132,255,0.1);position:relative;"><span style="position:absolute;top:-18px;left:4px;background:#0a84ff;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">' + labelOcr + '</span></div>' +
        '<div style="width:92%;height:46%;border:2.5px solid #34c759;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);position:relative;"><span style="position:absolute;bottom:-18px;left:4px;background:#34c759;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">2. Code-barres</span></div>';
    container.innerHTML = '<div style="position:relative;width:100%;max-width:440px;margin:10px auto 0;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3;">' +
      '<video id="dual-scan-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;display:block;"></video>' +
      '<div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:14px;padding:12px;pointer-events:none;">' +
      overlayHtml + '</div></div>';
    container.classList.add('active');
    btnStop.style.display = 'inline-block';
    setStatus('Démarrage caméra...', 'searching');

    try {
      const video = document.getElementById('dual-scan-video');
      isRunning = true;

      const handleMatch = async (code, origin) => {
        if (!isRunning || !code) return;
        await stopCamera();
        setStatus('Détecté (' + origin + ') : ' + code, 'success');
        onDetected(String(code));
      };

      // 1. Décodage code-barres vidéo continu haute vitesse (@zxing/browser)
      if (mode !== 'santon' && window.ZXingBrowser && window.ZXingBrowser.BrowserMultiFormatReader) {
        const reader = new window.ZXingBrowser.BrowserMultiFormatReader();
        zxingControls = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
          video,
          async (result) => {
            if (!isRunning || !result) return;
            const txt = String(result.getText ? result.getText() : result.text || '').trim();
            if (txt && isValidBarcode(txt, mode)) {
              await handleMatch(txt, 'code-barres');
            }
          }
        );
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
        video.srcObject = stream;
        await video.play();
      }
      setStatus('Caméra prête — visez le code-barres ou le numéro...', 'searching');

      // 2. OCR rapide sur worker persistant (zone bleue du haut)
      const ocrCanvas = document.createElement('canvas');
      const ocrCtx = ocrCanvas.getContext('2d', { willReadFrequently: true });
      const runOcrLoop = async () => {
        if (!isRunning) return;
        const isSanton = (mode === 'santon');
        const w = await getOcrWorker();
        if (w && video.readyState >= 2 && video.videoWidth) {
          try {
            if (mode === 'lego' || isSanton) {
              await w.setParameters({ tessedit_char_whitelist: '0123456789 ', tessedit_pageseg_mode: isSanton ? '7' : '6' });
            } else {
              await w.setParameters({ tessedit_char_whitelist: '0123456789ISBNisbnXx- ', tessedit_pageseg_mode: '6' });
            }
            const vw = video.videoWidth, vh = video.videoHeight;
            const sx = Math.floor(vw * 0.08), sy = Math.floor(vh * (isSanton ? 0.22 : 0.08));
            const sw = Math.floor(vw * 0.84), sh = Math.floor(vh * (isSanton ? 0.56 : 0.32));
            const outW = Math.min(isSanton ? 360 : 480, sw);
            const outH = Math.round(sh * (outW / sw));
            ocrCanvas.width = outW; ocrCanvas.height = outH;
            ocrCtx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
            if (isSanton) {
              const id = ocrCtx.getImageData(0, 0, outW, outH);
              const d = id.data;
              for (let i = 0; i < d.length; i += 4) {
                const g = 0.299 * d.at(i) + 0.587 * d.at(i + 1) + 0.114 * d.at(i + 2);
                const c = Math.max(0, Math.min(255, (g - 128) * 1.7 + 128));
                d.fill(c, i, i + 3);
              }
              ocrCtx.putImageData(id, 0, 0);
            }
            const { data: { text } } = await w.recognize(ocrCanvas);
            const found = extractCode(text, mode);
            if (found && isRunning) {
              await handleMatch(found, mode === 'lego' ? 'OCR Set' : (isSanton ? 'OCR Santon' : 'OCR ISBN/ISSN'));
              return;
            }
          } catch (e) {}
        }
        if (isRunning) ocrTimer = setTimeout(runOcrLoop, isSanton ? 50 : 100);
      };
      ocrTimer = setTimeout(runOcrLoop, 80);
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
    try {
      const qr = new Html5Qrcode('reader-hidden', { useBarCodeDetectorIfSupported: false });
      const txt = await qr.scanFile(file, false);
      qr.clear();
      if (txt && isValidBarcode(txt, mode)) { setStatus('Code-barres lu : ' + txt, 'success'); onDetected(txt); return; }
    } catch (e) {}
    const w = await getOcrWorker();
    if (w) {
      try {
        const { data: { text } } = await w.recognize(file);
        const found = extractCode(text, mode);
        if (found) { setStatus('Numéro lu : ' + found, 'success'); onDetected(found); return; }
      } catch (e) {}
    }
    if (typeof onFallbackOcr === 'function') onFallbackOcr(file);
    else setStatus('Aucun code-barres ni numéro valide détecté sur la photo.', 'error');
  }

  setTimeout(getOcrWorker, 500);
  return { startCamera, stopCamera, scanFromFile, setStatus };
})();
