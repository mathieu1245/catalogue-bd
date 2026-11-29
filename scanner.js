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

  function extractCodeFromText(text, mode = 'bd') {
    const raw = String(text || '');
    const normalized = raw
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/[\s.\-–—:_]+/g, '');

    if (mode === 'bd') {
      const m13 = normalized.match(/97\d{10}/);
      if (m13) return m13.at(0);
      const m10 = normalized.match(/(?:ISBN)?(\d{9}[\dXx])/i);
      if (m10) return m10.at(1).toUpperCase();
    } else if (mode === 'lego') {
      const mEan = normalized.match(/\d{12,13}/);
      if (mEan) return mEan.at(0);
      const mSet = raw.match(/\b\d{4,6}\b/);
      if (mSet) return mSet.at(0);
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
    if (container) {
      container.innerHTML = '';
      container.classList.remove('active');
    }
    if (btnStop) btnStop.style.display = 'none';
  }

  function buildOverlay(container, mode) {
    container.innerHTML = `
      <div style="position:relative;width:100%;max-width:440px;margin:10px auto 0;border-radius:12px;overflow:hidden;background:#000;aspect-ratio:4/3;">
        <video id="dual-scan-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;display:block;"></video>
        <div style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:14px;padding:12px;pointer-events:none;">
          <div style="width:92%;height:26%;border:2.5px dashed #0a84ff;border-radius:8px;background:rgba(10,132,255,0.08);position:relative;">
            <span style="position:absolute;top:-18px;left:4px;background:#0a84ff;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">${mode === 'lego' ? '1. N° Set LEGO' : '1. N° ISBN imprimé'}</span>
          </div>
          <div style="width:92%;height:46%;border:2.5px solid #34c759;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);position:relative;">
            <span style="position:absolute;bottom:-18px;left:4px;background:#34c759;color:#fff;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;">2. Code-barres</span>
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
      setStatus('Alignez le n° ISBN en haut (bleu) ou le code-barres en bas (vert)...', 'searching');

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      let nativeDetector = null;
      if ('BarcodeDetector' in window) {
        try {
          nativeDetector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
        } catch (e) {}
      }

      const handleMatch = async (code, origin) => {
        if (!isRunning || !code) return;
        await stopCamera();
        setStatus(`Détecté (${origin}) : ${code}`, 'success');
        onDetected(String(code));
      };

      scanTimer = setInterval(async () => {
        if (!isRunning || barcodeBusy || video.readyState < 2) return;
        const vw = video.videoWidth, vh = video.videoHeight;
        if (!vw || !vh) return;

        barcodeBusy = true;
        try {
          const sx = Math.floor(vw * 0.03), sy = Math.floor(vh * 0.38);
          const sw = Math.floor(vw * 0.94), sh = Math.floor(vh * 0.56);
          canvas.width = sw;
          canvas.height = sh;
          ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

          if (nativeDetector) {
            try {
              const codes = await nativeDetector.detect(canvas);
              if (codes && codes.length > 0 && codes.at(0).rawValue) {
                await handleMatch(codes.at(0).rawValue, 'code-barres');
                return;
              }
            } catch (e) {}
          }

          if (window.Html5Qrcode) {
            const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
            if (blob && isRunning) {
              const file = new File([blob], 'scan.jpg', { type: 'image/jpeg' });
              const reader = new Html5Qrcode('reader-hidden', {
                useBarCodeDetectorIfSupported: false,
                formatsToSupport: [
                  Html5QrcodeSupportedFormats.EAN_13,
                  Html5QrcodeSupportedFormats.EAN_8,
                  Html5QrcodeSupportedFormats.UPC_A,
                  Html5QrcodeSupportedFormats.UPC_E,
                  Html5QrcodeSupportedFormats.CODE_128
                ]
              });
              try {
                const txt = await reader.scanFile(file, false);
                reader.clear();
                if (txt) await handleMatch(txt, 'code-barres');
              } catch (e) {
                try { reader.clear(); } catch (_) {}
              }
            }
          }
        } finally {
          barcodeBusy = false;
        }
      }, 350);

      ocrTimer = setInterval(async () => {
        if (!isRunning || ocrBusy || typeof Tesseract === 'undefined' || video.readyState < 2) return;
        const vw = video.videoWidth, vh = video.videoHeight;
        if (!vw || !vh) return;

        ocrBusy = true;
        try {
          const ocrCanvas = document.createElement('canvas');
          const sx = Math.floor(vw * 0.03), sy = Math.floor(vh * 0.08);
          const sw = Math.floor(vw * 0.94), sh = Math.floor(vh * 0.36);
          ocrCanvas.width = sw;
          ocrCanvas.height = sh;
          const octx = ocrCanvas.getContext('2d');
          octx.filter = 'grayscale(1) contrast(1.8)';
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
      }, 1300);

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
