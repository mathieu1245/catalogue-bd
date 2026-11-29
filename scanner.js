window.ScannerModule = (() => {
  let stream = null;
  let scanTimer = null;
  let ocrTimer = null;
  let isRunning = false;
  let ocrBusy = false;
  let barcodeBusy = false;

  function setStatus(msg, type = 'searching') {
    const el = document.getElementById('scan-status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'scan-status ' + type;
  }

  function extractCode(text, mode) {
    const raw = String(text || '');
    const norm = raw.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/[^0-9Xx]/g, '');
    if (mode === 'bd') {
      const m13 = norm.match(/97[89]\d{10}/);
      if (m13) return m13[0];
      const m10 = norm.match(/\d{9}[\dXx]/);
      if (m10) return m10[0].toUpperCase();
    } else if (mode === 'lego') {
      const mEan = norm.match(/\d{12,13}/);
      if (mEan) return mEan[0];
      const mSet = raw.match(/\b\d{4,6}\b/);
      if (mSet) return mSet[0];
    }
    return null;
  }

  async function stopCamera() {
    isRunning = false;
    ocrBusy = false;
    barcodeBusy = false;
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (ocrTimer) { clearInterval(ocrTimer); ocrTimer = null; }
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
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

    container.innerHTML = `
      <div style="position:relative;width:100%;max-width:440px;margin:10px auto 0;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3;">
        <video id="dual-scan-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;display:block;"></video>
        <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:14px;padding:12px;pointer-events:none;">
          <div style="width:92%;height:26%;border:2.5px dashed #0a84ff;border-radius:8px;background:rgba(10,132,255,0.1);position:relative;">
            <span style="position:absolute;top:-18px;left:4px;background:#0a84ff;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">${mode === 'lego' ? '1. N° Set LEGO' : '1. N° ISBN imprimé'}</span>
          </div>
          <div style="width:92%;height:46%;border:2.5px solid #34c759;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);position:relative;">
            <span style="position:absolute;bottom:-18px;left:4px;background:#34c759;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">2. Code-barres</span>
          </div>
        </div>
      </div>`;
    container.classList.add('active');
    btnStop.style.display = 'inline-block';
    setStatus('Démarrage caméra...', 'searching');

    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
        });
      } catch (e) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }

      const video = document.getElementById('dual-scan-video');
      video.srcObject = stream;
      await video.play();
      isRunning = true;
      setStatus('Caméra active — cadrez le n° ISBN ou le code-barres...', 'searching');

      const handleMatch = async (code, origin) => {
        if (!isRunning || !code) return;
        await stopCamera();
        setStatus('Détecté (' + origin + ') : ' + code, 'success');
        onDetected(String(code));
      };

      // Zone 2 (bas) : Code-barres
      const barCanvas = document.createElement('canvas');
      const barCtx = barCanvas.getContext('2d', { willReadFrequently: true });
      let nativeDetector = null;
      if ('BarcodeDetector' in window) {
        try { nativeDetector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] }); } catch (e) {}
      }

      scanTimer = setInterval(async () => {
        if (!isRunning || barcodeBusy || video.readyState < 2 || !video.videoWidth) return;
        barcodeBusy = true;
        try {
          const vw = video.videoWidth, vh = video.videoHeight;
          const sx = Math.floor(vw * 0.03), sy = Math.floor(vh * 0.38);
          const sw = Math.floor(vw * 0.94), sh = Math.floor(vh * 0.56);
          barCanvas.width = sw; barCanvas.height = sh;
          barCtx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

          if (nativeDetector) {
            try {
              const res = await nativeDetector.detect(barCanvas);
              if (res && res.length && res[0].rawValue) {
                await handleMatch(res[0].rawValue, 'code-barres');
                return;
              }
            } catch (e) {}
          }

          if (window.Html5Qrcode) {
            const blob = await new Promise(r => barCanvas.toBlob(r, 'image/jpeg', 0.92));
            if (blob && isRunning) {
              const file = new File([blob], 'b.jpg', { type: 'image/jpeg' });
              const qr = new Html5Qrcode('reader-hidden', { useBarCodeDetectorIfSupported: false });
              try {
                const txt = await qr.scanFile(file, false);
                qr.clear();
                if (txt) await handleMatch(txt, 'code-barres');
              } catch (e) { try { qr.clear(); } catch (_) {} }
            }
          }
        } finally {
          barcodeBusy = false;
        }
      }, 400);

      // Zone 1 (haut) : OCR ISBN / Set imprimé
      const ocrCanvas = document.createElement('canvas');
      const ocrCtx = ocrCanvas.getContext('2d', { willReadFrequently: true });

      ocrTimer = setInterval(async () => {
        if (!isRunning || ocrBusy || typeof Tesseract === 'undefined' || video.readyState < 2 || !video.videoWidth) return;
        ocrBusy = true;
        try {
          const vw = video.videoWidth, vh = video.videoHeight;
          const sx = Math.floor(vw * 0.03), sy = Math.floor(vh * 0.08);
          const sw = Math.floor(vw * 0.94), sh = Math.floor(vh * 0.36);
          ocrCanvas.width = sw; ocrCanvas.height = sh;
          ocrCtx.filter = 'grayscale(1) contrast(1.8)';
          ocrCtx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

          const { data: { text } } = await Tesseract.recognize(ocrCanvas, 'eng');
          const preview = text.replace(/\s+/g, ' ').trim().slice(0, 40);
          if (preview && isRunning) setStatus('Lecture en cours : "' + preview + '"', 'searching');

          const found = extractCode(text, mode);
          if (found && isRunning) {
            await handleMatch(found, mode === 'lego' ? 'OCR Set' : 'OCR ISBN');
          }
        } catch (e) {
        } finally {
          ocrBusy = false;
        }
      }, 1500);

    } catch (err) {
      await stopCamera();
      setStatus('Caméra indisponible (' + (err.message || err) + '). Utilisez 🖼️ Photo.', 'error');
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
      if (txt) { setStatus('Code-barres lu : ' + txt, 'success'); onDetected(txt); return; }
    } catch (e) {}

    if (typeof Tesseract !== 'undefined') {
      try {
        setStatus('Lecture OCR sur la photo...', 'searching');
        const { data: { text } } = await Tesseract.recognize(file, 'eng');
        const found = extractCode(text, mode);
        if (found) { setStatus('Numéro lu : ' + found, 'success'); onDetected(found); return; }
      } catch (e) {}
    }

    if (typeof onFallbackOcr === 'function') onFallbackOcr(file);
    else setStatus('Aucun code-barres ni numéro détecté sur la photo.', 'error');
  }

  return { startCamera, stopCamera, scanFromFile, setStatus };
})();
