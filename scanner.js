window.ScannerModule = (() => {
  let stream = null;
  let scanTimer = null;
  let ocrTimer = null;
  let isRunning = false;
  let ocrBusy = false;

  function setStatus(msg, type = 'searching') {
    const el = document.getElementById('scan-status');
    if (!el) return;
    el.textContent = msg;
    el.className = 'scan-status ' + type;
  }

  function extractCodeFromText(text, mode = 'bd') {
    const clean = String(text || '').replace(/[\s-]+/g, '');
    if (mode === 'bd') {
      const m13 = clean.match(/97[89]\d{10}/);
      if (m13) return m13;
      const m10 = clean.match(/(?:ISBN[:\s]*)?(\d{9}[\dXx])/i);
      if (m10) return m10.toUpperCase();
    } else if (mode === 'lego') {
      const mEan = clean.match(/\b\d{12,13}\b/);
      if (mEan) return mEan;
      const mSet = String(text || '').match(/\b\d{4,6}\b/);
      if (mSet) return mSet;
    }
    return null;
  }

  async function stopCamera() {
    isRunning = false;
    ocrBusy = false;
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (ocrTimer) { clearInterval(ocrTimer); ocrTimer = null; }
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
    const container = document.getElementById('reader-container');
    const btnStop = document.getElementById('btn-stop-scan');
    if (container) {
      container.innerHTML = '';
      container.classList.remove('active');
    }
    if (btnStop) btnStop.style.display = 'none';
  }

  function buildOverlay(container, mode) {
    container.innerHTML = `
      <div style="position:relative;width:100%;max-width:420px;margin:10px auto 0;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3;">
        <video id="dual-scan-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;display:block;"></video>
        <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:10px;padding:12px;pointer-events:none;">
          <div style="width:86%;height:34%;border:2.5px solid #34c759;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);position:relative;">
            <span style="position:absolute;top:-18px;left:4px;background:#34c759;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">1. Code-barres</span>
          </div>
          <div style="width:86%;height:24%;border:2.5px dashed #0a84ff;border-radius:8px;background:rgba(10,132,255,0.08);position:relative;">
            <span style="position:absolute;bottom:-18px;left:4px;background:#0a84ff;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">${mode === 'lego' ? '2. N° Set LEGO' : '2. N° ISBN imprimé'}</span>
          </div>
        </div>
      </div>
    `;
  }

  async function startCamera(onDetected) {
    await stopCamera();
    const container = document.getElementById('reader-container');
    const btnStop = document.getElementById('btn-stop-scan');
    const mode = document.getElementById('item-categorie')?.value || 'bd';

    buildOverlay(container, mode);
    container.classList.add('active');
    btnStop.style.display = 'inline-block';
    setStatus('Activation de la caméra...', 'searching');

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
      setStatus('Alignez le code-barres (vert) ou le n° ISBN (bleu)...', 'searching');

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const nativeDetector = ('BarcodeDetector' in window)
        ? new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] })
        : null;

      let zxingReader = null;
      if (window.__Html5QrcodeLibrary__ && window.Html5Qrcode) {
        try { zxingReader = new Html5Qrcode('reader-hidden', { useBarCodeDetectorIfSupported: false }); } catch (e) {}
      }

      const handleMatch = async (code, origin) => {
        if (!isRunning) return;
        await stopCamera();
        setStatus(`Détecté (${origin}) : ${code}`, 'success');
        onDetected(code);
      };

      // Boucle rapide Zone 1 : Code-barres (toutes les 220 ms)
      scanTimer = setInterval(async () => {
        if (!isRunning || video.readyState < 2) return;
        const vw = video.videoWidth, vh = video.videoHeight;
        if (!vw || !vh) return;

        // Recadrage sur la zone supérieure (code-barres)
        const sx = Math.floor(vw * 0.07), sy = Math.floor(vh * 0.18);
        const sw = Math.floor(vw * 0.86), sh = Math.floor(vh * 0.42);
        canvas.width = sw;
        canvas.height = sh;
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

        if (nativeDetector) {
          try {
            const codes = await nativeDetector.detect(canvas);
            if (codes && codes.length && codes.rawValue) {
              await handleMatch(codes.rawValue, 'code-barres');
              return;
            }
          } catch (e) {}
        }

        if (zxingReader) {
          canvas.toBlob(async (blob) => {
            if (!blob || !isRunning) return;
            try {
              const file = new File([blob], 'frame.jpg', { type: 'image/jpeg' });
              const txt = await zxingReader.scanFile(file, false);
              if (txt) await handleMatch(txt, 'code-barres');
            } catch (e) {}
          }, 'image/jpeg', 0.85);
        }
      }, 250);

      // Boucle OCR Zone 2 : Numéro ISBN / Set imprimé (toutes les 1,4 s)
      ocrTimer = setInterval(async () => {
        if (!isRunning || ocrBusy || typeof Tesseract === 'undefined' || video.readyState < 2) return;
        const vw = video.videoWidth, vh = video.videoHeight;
        if (!vw || !vh) return;

        ocrBusy = true;
        try {
          const ocrCanvas = document.createElement('canvas');
          const sx = Math.floor(vw * 0.07), sy = Math.floor(vh * 0.50);
          const sw = Math.floor(vw * 0.86), sh = Math.floor(vh * 0.32);
          ocrCanvas.width = sw;
          ocrCanvas.height = sh;
          const octx = ocrCanvas.getContext('2d');
          octx.filter = 'grayscale(1) contrast(1.6)';
          octx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

          const { data: { text } } = await Tesseract.recognize(ocrCanvas, 'eng');
          const found = extractCodeFromText(text, mode);
          if (found && isRunning) {
            await handleMatch(found, mode === 'lego' ? 'OCR Set' : 'OCR ISBN');
          }
        } catch (e) {
        } finally {
          ocrBusy = false;
        }
      }, 1400);

    } catch (err) {
      await stopCamera();
      setStatus('Caméra indisponible (' + (err.message || err) + '). Utilisez 🖼️ Photo.', 'error');
    }
  }

  async function scanFromFile(file, onDetected, onFallbackOcr) {
    if (!file) return;
    await stopCamera();
    const mode = document.getElementById('item-categorie')?.value || 'bd';
    setStatus('Analyse de la photo (code-barres + ISBN)...', 'searching');

    // 1. Essai lecture code-barres
    try {
      const fileScanner = new Html5Qrcode('reader-hidden', { useBarCodeDetectorIfSupported: false });
      const decodedText = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      if (decodedText) {
        setStatus('Code-barres lu sur la photo : ' + decodedText, 'success');
        onDetected(decodedText);
        return;
      }
    } catch (e) {}

    // 2. Repli automatique OCR sur la photo (lit l'ISBN imprimé ou le n° de set)
    if (typeof Tesseract !== 'undefined') {
      try {
        setStatus('Lecture du texte ISBN / numéro sur la photo...', 'searching');
        const { data: { text } } = await Tesseract.recognize(file, 'eng');
        const found = extractCodeFromText(text, mode);
        if (found) {
          setStatus('Numéro détecté sur la photo : ' + found, 'success');
          onDetected(found);
          return;
        }
      } catch (e) {}
    }

    if (typeof onFallbackOcr === 'function') {
      onFallbackOcr(file);
    } else {
      setStatus('Aucun code-barres ni numéro ISBN détecté sur cette photo.', 'error');
    }
  }

  return { startCamera, stopCamera, scanFromFile, setStatus };
})();
