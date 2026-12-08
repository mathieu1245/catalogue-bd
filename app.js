(() => {
  const cfg = window.APP_CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) { alert('Configurez config.js'); return; }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let currentUser = null, allPersonnes = [], allItems = [], allPartages = [], isSignUpMode = false, currentDetailItem = null, editingItemId = null;
  const $ = (id) => document.getElementById(id) || { addEventListener:()=>{}, style:{}, value:"all", options:[], innerHTML:"" };
  const esc = (s) => String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  const DAKAR_SUBCATS={'Camion':{titre:'Modèle *',num:'Numéro',author:'Fabricant',editor:'Marque',annee:'Année de participation',ref:'Référence'},'Voiture':{titre:'Modèle *',num:'Numéro',author:'Fabricant',editor:'Marque',annee:'Année de participation',ref:'Référence'},'Objets':{titre:'Nom de l’objet *',num:'Numéro',author:'Fabricant',editor:'Nature de l’objet',annee:'Année',ref:'Référence'},'Décalcomanie':{titre:'Modèle *',num:'Numéro',author:'Fabricant',editor:'Marque',annee:'Année de participation',ref:'Référence'},'Projet en cours':{titre:'Modèle *',num:'Numéro',author:'Fabricant',editor:'Marque',annee:'Année de participation',ref:'Référence'},'Liste des engagés':{titre:'Titre / Édition *',num:'N° de course / Page',author:'Pilote / Copilote',editor:'Écurie / Véhicule',annee:'Année du rallye',ref:'Référence / Source'},'Livres/Revue':{titre:'Titre *',num:'N° de revue / Pages',author:'Auteur(s)',editor:'Éditeur',annee:'Année de parution',ref:'ISBN / Code-barres'}};
  const CATS = {
    bd: { icon: '📚', label: 'BD', num: 'Tome', author: 'Auteur(s)', editor: 'Éditeur', ref: 'ISBN / Code-barres' },
    lego: { icon: '🧱', label: 'LEGO', num: 'N° de set', author: 'Nombre de pièces', editor: 'Marque', ref: 'Code-barres EAN' },
    santon: { icon: '🏺', label: 'Santon', num: 'Taille', author: 'Santonnier', editor: 'Finition', ref: 'Référence' },
    vehicule: { icon: '🚗', label: 'Véhicule', num: 'Échelle', author: 'Fabricant', editor: 'Marque', ref: 'Référence' },
    'paris-dakar': { icon: '🏜️', label: 'Paris-Dakar', num: 'Échelle / N°', author: 'Fabricant / Auteur', editor: 'Marque / Éditeur', ref: 'Référence / ISBN' }
  };

  async function initAuth() {
    const { data: { session } } = await sb.auth.getSession();
    onAuth(session);
    sb.auth.onAuthStateChange((_e, s) => onAuth(s));
  }

  function onAuth(session) {
    currentUser = session?.user || null;
    $('auth-screen').style.display = currentUser ? 'none' : 'flex';
    $('app-screen').style.display = currentUser ? 'block' : 'none';
    if (currentUser) loadData();
  }

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('auth-email').value.trim(), password = $('auth-password').value, err = $('auth-error');
    err.style.display = 'none';
    const { error } = isSignUpMode ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
    if (error) { err.textContent = error.message; err.style.display = 'block'; }
    else if (isSignUpMode) { err.style.background = '#d4edda'; err.style.color = '#155724'; err.textContent = 'Compte créé ! Connectez-vous.'; err.style.display = 'block'; }
  });

  $('toggle-auth-mode').addEventListener('click', (e) => {
    e.preventDefault();
    isSignUpMode = !isSignUpMode;
    $('auth-title').textContent = isSignUpMode ? 'Créer un compte' : 'Connexion';
    $('auth-submit-btn').textContent = isSignUpMode ? "S'inscrire" : 'Se connecter';
    e.target.textContent = isSignUpMode ? 'Se connecter' : 'Créer un compte';
  });

  
  function syncFormPersonneSelect(preferred) {
    const sel = document.getElementById("item-personne");
    const homeSel = document.getElementById("active-personne");
    if (!sel) return;
    sel.disabled = false;
    sel.removeAttribute("disabled");
    let noms = [];
    if (homeSel && homeSel.options && homeSel.options.length) {
      noms = Array.from(homeSel.options)
        .map(o => (o.value || "").trim())
        .filter(val => val && val !== "all");
    }
    if (!noms.length) {
      noms = Array.from(new Set(allPersonnes.map(p => (p.nom || "").trim()).filter(Boolean)));
    }
    if (!noms.length) noms = ["Moi"];
    const cur = (preferred && preferred !== "all") ? preferred : (homeSel && homeSel.value !== "all" ? homeSel.value : noms[0]);
    if (cur && !noms.includes(cur)) noms.push(cur);
    sel.innerHTML = noms.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("") + `<option value="__new__">➕ Nouvelle personne...</option>`;
    sel.value = cur && noms.includes(cur) ? cur : noms[0];
  }

  $('btn-logout').addEventListener('click', () => sb.auth.signOut());

  let isLoadingData = false;
  async function loadData() {
    if (isLoadingData) return;
    isLoadingData = true;
    try {
    let [pRes, iRes, shRes] = await Promise.all([
      sb.from("personnes").select("*").order("nom"),
      sb.from("items").select("*").order("created_at", { ascending: false }),
      sb.from("partages").select("*").order("created_at", { ascending: false })
    ]);
    allPersonnes = pRes.data || [];
    allItems = iRes.data || [];
    allPartages = shRes.data || [];

    if (allPersonnes.length === 0) {
      const mw = document.getElementById("modal-welcome-prenom");
      const fw = document.getElementById("form-welcome-prenom");
      if (mw && fw) {
        mw.classList.add("active"); mw.style.display = "flex";
        fw.onsubmit = async (e) => {
          e.preventDefault();
          const btn = fw.querySelector("button[type=submit]");
          if (btn) btn.disabled = true;
          const prenom = document.getElementById("welcome-prenom-input").value.trim();
          if (!prenom) { if (btn) btn.disabled = false; return; }
          const { data: existingP } = await sb.from("personnes").select("id").eq("user_id", currentUser.id).ilike("nom", prenom);
          if (!existingP || !existingP.length) {
            const { error } = await sb.from("personnes").insert([{ user_id: currentUser.id, nom: prenom }]);
            if (error) { if (btn) btn.disabled = false; alert("Erreur : " + error.message); return; }
          }
          if (error) { alert("Erreur : " + error.message); return; }
          await sb.from("items").update({ personne: prenom }).eq("user_id", currentUser.id).eq("personne", "Moi");
          localStorage.setItem("selected_personne", prenom);
          mw.classList.remove("active"); mw.style.display = "none";
          await loadData();
        };
        return;
      }
    }

    const personnes = [...new Set(allPersonnes.map(p => p.nom).filter(Boolean))];
    const listP = personnes.length ? personnes : ['Moi'];
    const selP = $('active-personne'), prevP = localStorage.getItem("selected_personne") || selP.value;
    selP.innerHTML = listP.map(p => `<option value="${esc(p)}">👤 ${esc(p)}</option>`).join('');
    selP.value = listP.includes(prevP) ? prevP : listP.at(0);
    localStorage.setItem("selected_personne", selP.value);
    selP.onchange = () => { localStorage.setItem("selected_personne", selP.value); updateColFilter(); renderItems(); };

    const itemPers = $('item-personne');
    if (itemPers && itemPers.tagName === 'SELECT') {
      const cur = itemPers.value;
      syncFormPersonneSelect(); if (false) itemPers.innerHTML = listP.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
      itemPers.value = listP.includes(cur) ? cur : listP.at(0);
    }

    updateColFilter();
    renderItems();
    } finally {
      isLoadingData = false;
    }
  }


  function samePerson(a, b) {
    return String(a || 'Moi').trim().toLowerCase() === String(b || 'Moi').trim().toLowerCase();
  }

  function updateColFilter() {
    const pers = $('active-personne').value || 'Moi';
    const selC = $('filter-categorie');
    const selS = $('filter-serie');
    if (!selS || !selS.options) return;

    const myItems = allItems.filter(i => samePerson(i.personne, pers) || (currentUser && i.user_id && i.user_id !== currentUser.id));
    if (selC && selC.options) {
      const prevC = selC.value || 'all';
      const usedCats = [...new Set(myItems.map(i => i.categorie).filter(Boolean))];
      if (!usedCats.length) {
        selC.innerHTML = '<option value="all">🏷️ Catégorie</option>';
        selC.value = 'all';
        selC.disabled = true;
      } else {
        selC.disabled = false;
        selC.innerHTML = '<option value="all">🏷️ Toutes ses catégories (' + myItems.length + ')</option>' +
          usedCats.map(c => `<option value="${esc(c)}">${CATS[c]?.icon || ''} ${CATS[c]?.label || esc(c)}</option>`).join('');
        selC.value = usedCats.includes(prevC) ? prevC : 'all';
      }
    }

    const cat = selC ? selC.value : 'all';
    const prevS = selS.value || 'all';

    const placeholders = {
      all: '🔍 Rechercher dans la collection de ' + pers + '...',
      bd: '🔍 Rechercher BD : titre, série, auteur, éditeur, tome, ISBN...',
      lego: '🔍 Rechercher LEGO : nom du set, thème, n° set, pièces...',
      santon: '🔍 Rechercher Santon : nom (Augustin...), collection, réf (7131)...',
      vehicule: '🔍 Rechercher Véhicule : modèle, marque, échelle, fabricant...',
      'paris-dakar': '🔍 Rechercher Paris-Dakar : véhicule, pilote, sous-catégorie, marque, année...'
    };
    if ($('search-input')) $('search-input').placeholder = placeholders[cat] || placeholders.all;

    const series = [...new Set(
      myItems
        .filter(i => cat === 'all' || i.categorie === cat)
        .map(i => (i.serie || '').trim())
        .filter(Boolean)
    )].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));

    const labelAll = cat === 'lego' ? '📂 Tous thèmes LEGO' : (cat === 'santon' ? '📂 Toutes collections' : (cat === 'paris-dakar' ? '📂 Toutes sous-catégories' : '📂 Toutes séries / thèmes'));
    selS.innerHTML = `<option value="all">${labelAll}</option>` + series.map(sr => `<option value="${esc(sr)}">${esc(sr)}</option>`).join('');
    selS.value = series.includes(prevS) ? prevS : 'all';
  }

  function renderItems() {
    const cat = $('filter-categorie').value;
    const pers = $('active-personne').value || 'Moi';
    const serieFilter = $('filter-serie').value || 'all';
    const sortMode = $('filter-sort').value || 'serie_num';
    const q = $('search-input').value.toLowerCase().trim();

    const list = allItems.filter(i => {
      const isShared = currentUser && i.user_id && i.user_id !== currentUser.id;
      if (!isShared && !samePerson(i.personne, pers)) return false;
      if (cat !== 'all' && i.categorie !== cat) return false;
      if (serieFilter !== 'all' && (i.serie || '').trim() !== serieFilter) return false;
      if (q && ![i.titre, i.serie, i.numero, i.auteur_marque, i.editeur, i.annee, i.code_barre, i.notes].join(' ').toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortMode === 'serie_num') {
        const sA = (a.serie || 'zzz').trim(), sB = (b.serie || 'zzz').trim();
        const cmpS = sA.localeCompare(sB, 'fr', { numeric: true });
        if (cmpS !== 0) return cmpS;
        const nA = parseFloat(String(a.numero || '').replace(/[^0-9.]/g, ''));
        const nB = parseFloat(String(b.numero || '').replace(/[^0-9.]/g, ''));
        if (!isNaN(nA) && !isNaN(nB) && nA !== nB) return nA - nB;
        return String(a.titre || '').localeCompare(String(b.titre || ''), 'fr', { numeric: true });
      }
      if (sortMode === 'titre') {
        return String(a.titre || '').localeCompare(String(b.titre || ''), 'fr', { numeric: true });
      }
      if (sortMode === 'annee') {
        return String(b.annee || '').localeCompare(String(a.annee || ''), 'fr', { numeric: true });
      }
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });

    const box = $('items-container');
    if (!list.length) { box.innerHTML = '<div class="empty-state"><p style="font-size:36px;">📦</p><p>Aucun objet trouvé. Appuyez sur <strong>+</strong> !</p></div>'; return; }
    box.innerHTML = `<div class="collection-group">` + list.map(i => {
      const isDakarVeh = i.categorie === 'paris-dakar' && ['Camion', 'Voiture', 'Décalcomanie', 'Projet en cours'].includes(i.serie);
      const isDakarObj = i.categorie === 'paris-dakar' && i.serie === 'Objets';
      const isPubVeh = i.categorie === 'vehicule';
      const isBook = i.categorie === 'bd' || i.categorie === 'livre';
      const cardTitle = isDakarVeh ? [i.editeur, i.titre].filter(Boolean).map(esc).join(' ') : esc(i.titre);
      const numBd = (isBook && i.numero) ? `Tome ${esc(i.numero)}` : '';
      const etatMatch = isBook && i.notes ? i.notes.match(/^État\s*:\s*([^\n]+)/i) : null;
      const etatLabel = etatMatch ? `État : ${esc(etatMatch[1].trim())}` : '';
      const sub = isPubVeh
        ? [[i.editeur, i.code_barre].filter(Boolean).map(esc).join(' '), i.numero ? esc(i.numero) : '', i.auteur_marque ? esc(i.auteur_marque) : '', i.annee ? `Réf. ${esc(i.annee)}` : ''].filter(Boolean).join(' • ')
        : isDakarVeh
        ? [i.annee ? esc(i.annee) : '', i.numero ? `N° ${esc(i.numero)}` : ''].filter(Boolean).join(' • ')
        : isDakarObj
          ? [i.editeur ? esc(i.editeur) : '', i.annee ? esc(i.annee) : ''].filter(Boolean).join(' • ')
          : (i.categorie === 'paris-dakar' && i.serie === 'Livres/Revue')
            ? [i.numero ? `N° ${esc(i.numero)}` : '', i.editeur ? esc(i.editeur) : ''].filter(Boolean).join(' • ') || 'Livres/Revue'
            : [i.serie ? esc(i.serie) : '', numBd, etatLabel].filter(Boolean).join(' • ');
      const isShared = currentUser && i.user_id && i.user_id !== currentUser.id;
      const badgeShared = isShared ? ` <span style="font-size:11px;background:#eef6ff;color:#007aff;padding:2px 6px;border-radius:6px;font-weight:600;">👁 Partagé</span>` : '';
      return `<div class="item-card" data-id="${i.id}"><div class="item-info"><h3>${cardTitle}${badgeShared}</h3>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
    }).join('') + `</div>`;
    box.querySelectorAll('.item-card').forEach(c => c.addEventListener('click', () => openDetail(c.dataset.id)));
  }

  ['filter-categorie', 'active-personne'].forEach(id => {
    const el = $(id);
    if (el && el.addEventListener) el.addEventListener('change', () => { updateColFilter(); renderItems(); });
  });
  ['filter-serie', 'filter-sort'].forEach(id => {
    const el = $(id);
    if (el && el.addEventListener) el.addEventListener('change', renderItems);
  });

  $('search-input').addEventListener('input', renderItems);

  $('btn-fab-add').addEventListener('click', () => {
    editingItemId = null;
    const mh = document.querySelector('#modal-add .modal-header h2');
    if (mh) mh.textContent = 'Ajouter un objet';
    $('form-add-item').reset(); if ($('item-etat')) $('item-etat').value = '';
    $('search-results').innerHTML = '';
    $('item-photo-preview').style.display = 'none';
    $('item-photo-url').value = '';
    ScannerModule.stopCamera();
    $('scan-status').className = 'scan-status';
    const activeCat = $('filter-categorie').value; const activePers = $('active-personne').value; if (activePers !== 'all') $('item-personne').value = activePers;
    if (activeCat !== 'all') $('item-categorie').value = activeCat;
    adaptForm(); document.querySelectorAll("#form-add-item [required]").forEach(el => { if (el.offsetParent === null) el.removeAttribute("required"); });
    if (typeof syncFormPersonneSelect === 'function') syncFormPersonneSelect($('active-personne')?.value !== 'all' ? $('active-personne')?.value : '');
    $('modal-add').classList.add('active');
  });

  $('item-categorie').addEventListener('change', adaptForm); if ($('item-serie-dakar')) $('item-serie-dakar').addEventListener('change', (e) => { $('item-serie').value = e.target.value; adaptForm(); }); if ($('item-serie-vehicule')) $('item-serie-vehicule').addEventListener('change', (e) => { $('item-serie').value = e.target.value; });
  function adaptForm(){const cat=$('item-categorie').value,m=CATS[cat]||CATS.bd,isLego=cat==='lego',isSanton=cat==='santon',isVehCat=cat==='vehicule',isDakar=cat==='paris-dakar',subDakar=isDakar?($('item-serie-dakar')?.value||$('item-serie')?.value||''):'',dm=isDakar?DAKAR_SUBCATS[subDakar]:null,isDakarBook=isDakar&&subDakar==='Livres/Revue',isDakarVeh=isDakar&&['Camion','Voiture','Décalcomanie','Projet en cours'].includes(subDakar),isDakarObj=isDakar&&subDakar==='Objets',isDakarEng=isDakar&&subDakar==='Liste des engagés',hasPhotoBtn=isDakarVeh||isDakarObj||isDakarEng||isDakarBook||isVehCat;if($('label-titre'))$('label-titre').textContent=dm?.titre||'Titre / Nom *';$('label-numero').textContent=dm?.num||m.num;$('label-auteur').textContent=dm?.author||m.author;$('label-editeur').textContent=dm?.editor||m.editor;$('label-ref').textContent=dm?.ref||m.ref;if($('label-annee'))$('label-annee').textContent=dm?.annee||'Année';if($('label-serie'))$('label-serie').textContent=isDakar?'Sous-catégorie':'Série / Thème';if($('item-serie'))$('item-serie').style.display=(isDakar||isVehCat)?'none':'block';if($('item-serie-vehicule')){$('item-serie-vehicule').style.display=isVehCat?'block':'none';if(isVehCat)$('item-serie-vehicule').value=$('item-serie').value||''}if($('item-serie-dakar')){$('item-serie-dakar').style.display=isDakar?'block':'none';if(isDakar)$('item-serie-dakar').value=$('item-serie').value||''}if($('btn-find-dakar-photo')){$('btn-find-dakar-photo').style.display=hasPhotoBtn?'block':'none';$('btn-find-dakar-photo').textContent=isDakarEng?'🏜️ Générer le logo Touareg + Année':(isDakarBook?'🌐 Trouver la couverture sur Google Images':'🌐 Trouver une photo sur Google Images')}if(!hasPhotoBtn&&$('dakar-photo-results'))$('dakar-photo-results').innerHTML='';const isBookCat=(cat==='bd'||cat==='livre');if($('etat-livre-box'))$('etat-livre-box').style.display=(isBookCat||isDakarBook)?'block':'none';const isScan=isBookCat||cat==='lego'||cat==='santon'||isDakarBook;if(!isScan)ScannerModule.stopCamera();$('scanner-box').style.display=isScan?'block':'none';$('web-link-box').style.display=(isScan||hasPhotoBtn)?'none':'block';const srGrp=$('item-serie')?.closest('.form-group'),nmGrp=$('item-numero')?.closest('.form-group'),auGrp=$('item-auteur')?.closest('.form-group'),edGrp=$('item-editeur')?.closest('.form-group'),rfGrp=$('item-code-barre')?.closest('.form-group'),ntGrp=$('item-notes')?.closest('.form-group'),anGrp=$('item-annee')?.closest('.form-group');if(srGrp)srGrp.style.display='block';if(nmGrp)nmGrp.style.display=(isSanton||isDakarObj||isDakarEng)?'none':'block';if(auGrp)auGrp.style.display=(hasPhotoBtn&&!isDakarBook&&!isVehCat)?'none':'block';if(edGrp)edGrp.style.display=(isLego||isSanton||isDakarEng)?'none':'block';if(rfGrp)rfGrp.style.display=(hasPhotoBtn&&!isDakarBook&&!isVehCat)?'none':'block';if(ntGrp)ntGrp.style.display=isLego?'none':'block';if(anGrp)anGrp.style.display=isSanton?'none':'block';
const g2=document.getElementById('form-grid-2'),g3=document.getElementById('form-grid-3');
if(g2&&g3&&auGrp&&edGrp&&rfGrp&&anGrp){
  if(isVehCat){
    g2.appendChild(edGrp);g2.appendChild(rfGrp);
    g3.appendChild(auGrp);g3.appendChild(anGrp);
    if($('label-editeur'))$('label-editeur').textContent='Marque du véhicule';
    if($('label-ref'))$('label-ref').textContent='Modèle du véhicule';
    if($('label-auteur'))$('label-auteur').textContent='Fabricant';
    if($('label-annee'))$('label-annee').textContent='Référence';
  }else{
    g2.appendChild(auGrp);g2.appendChild(edGrp);
    g3.appendChild(anGrp);g3.appendChild(rfGrp);
  }
}$('api-query-input').placeholder=(isBookCat||isDakarBook)?'ISBN ou titre du livre / revue...':(cat==='santon'?'Réf. Escoffier (ex: 7131) ou nom (Augustin)...':'N° set LEGO (ex: 75192)...')}

    async function makeDakarTouaregLogo(year){const c=document.createElement("canvas");c.width=400;c.height=420;const ctx=c.getContext("2d");ctx.fillStyle="#ffffff";ctx.fillRect(0,0,400,420);ctx.strokeStyle="#e5e5ea";ctx.lineWidth=4;ctx.strokeRect(8,8,384,384);try{const img=await new Promise((res,rej)=>{const im=new Image();im.onload=()=>res(im);im.onerror=rej;im.src="./dakar-touareg.png"});const s=Math.min(250/img.width,285/img.height),w=img.width*s,h=img.height*s;ctx.drawImage(img,(400-w)/2,18+(285-h)/2,w,h)}catch(e){}ctx.fillStyle="#1c1917";ctx.font="900 54px -apple-system,BlinkMacSystemFont,sans-serif";ctx.textAlign="center";ctx.fillText(String(year||""),200,380);return c.toDataURL("image/png")}
  async function findDakarVisual(autoPick=false){const cat=$('item-categorie').value,sub=($('item-serie-dakar')?.value||$('item-serie').value).trim(),an=$('item-annee').value.trim(),ed=$('item-editeur').value.trim(),ti=$('item-titre').value.trim(),nu=$('item-numero').value.trim(),au=$('item-auteur').value.trim(),sr=$('item-serie').value.trim(),cb=$('item-code-barre').value.trim();if(sub==="Liste des engagés"){if(!an){if(!autoPick)alert("Renseignez l’année pour générer le logo.");return}const dataUrl=await makeDakarTouaregLogo(an);$('item-photo-url').value=dataUrl;const p=$('item-photo-preview');p.src=dataUrl;p.style.display="block";$('dakar-photo-results').innerHTML="";return}if(!ed&&!ti){if(!autoPick)alert(sub==="Objets"?"Renseignez le nom ou la nature de l’objet.":"Renseignez au moins la marque ou le modèle.");return}const q=cat==="vehicule"?[sr,ed,ti,cb,an,nu,au].filter(Boolean).join(" "):(sub==="Livres/Revue"?[ti,nu?"n°"+nu:"",an,"Paris Dakar"].filter(Boolean).join(" "):(sub==="Objets"?[ti,ed,"Paris Dakar",an].filter(Boolean).join(" "):[ed,ti,"Paris Dakar",an,nu].filter(Boolean).join(" ")));const gUrl="https://www.google.com/search?tbm=isch&q="+encodeURIComponent(q);const isVeh=cat==="paris-dakar"&&["Camion","Voiture","Décalcomanie","Projet en cours"].includes(sub);const ddUrl=(an&&parseInt(an,10)>=1979&&parseInt(an,10)<=1985)?"https://www.dakardantan.com/paris-dakar-"+an+"/engages.html":"https://www.dakardantan.com/recherche.html?recherche="+encodeURIComponent([ed,ti,nu].filter(Boolean).join(" "));const b=$('dakar-photo-results');const btns=`<div style="grid-column:1/-1;display:flex;flex-direction:column;gap:6px;margin-top:4px;">${isVeh?`<a href="${ddUrl}" target="_blank" rel="noopener" style="display:block;text-align:center;padding:9px 12px;background:#fff7ed;color:#c2410c;border:1px solid #fdba74;border-radius:8px;font-weight:600;text-decoration:none;">🏜️ Ouvrir Dakar d’Antan (${an||"archives"}) ↗</a>`:""}<a href="${gUrl}" target="_blank" rel="noopener" style="display:block;text-align:center;padding:9px 12px;background:#eef6ff;color:#007aff;border:1px solid #b6d8ff;border-radius:8px;font-weight:600;text-decoration:none;">🌐 Ouvrir Google Images : « ${esc(q)} » ↗</a></div>`;b.innerHTML=btns+(isVeh?"<small style='grid-column:1/-1;color:#636366;'>🔍 Recherche sur Dakar d’Antan...</small>":"");if(isVeh&&WebScraperModule.searchDakarDantan){const ddImgs=await WebScraperModule.searchDakarDantan(an,[ed,ti].filter(Boolean).join(" "),nu);b.innerHTML=btns+(ddImgs.length?ddImgs.map(u=>`<img src="${esc(u)}" style="width:100%;height:78px;object-fit:cover;border-radius:8px;cursor:pointer;border:2px solid transparent;" onerror="this.remove()">`).join(""):"<small style='grid-column:1/-1;color:#636366;'>Aucune fiche auto sur Dakar d’Antan, utilisez les boutons ci-dessus.</small>");b.querySelectorAll("img").forEach(im=>im.addEventListener("click",()=>{$('item-photo-url').value=im.src;const p=$('item-photo-preview');p.src=im.src;p.style.display="block";b.querySelectorAll("img").forEach(x=>x.style.borderColor="transparent");im.style.borderColor="#007aff"}))}else if(cat==="vehicule"&&WebScraperModule.searchDakarPhotos){b.innerHTML=btns+"<small style='grid-column:1/-1;color:#636366;'>🔍 Recherche d’aperçus disponibles...</small>";const shortVehQ=[ed,ti,cb].filter(Boolean).join(" ");const vImgs=await WebScraperModule.searchDakarPhotos(shortVehQ);b.innerHTML=btns+(vImgs.length?vImgs.map(u=>`<img src="${esc(u)}" style="width:100%;height:78px;object-fit:cover;border-radius:8px;cursor:pointer;border:2px solid transparent;" onerror="this.remove()">`).join(""):"<small style='grid-column:1/-1;color:#636366;'>Aucun aperçu libre trouvé, touchez le bouton Google Images ci-dessus.</small>");b.querySelectorAll("img").forEach(im=>im.addEventListener("click",()=>{$('item-photo-url').value=im.src;const p=$('item-photo-preview');p.src=im.src;p.style.display="block";b.querySelectorAll("img").forEach(x=>x.style.borderColor="transparent");im.style.borderColor="#007aff"}))}else{const lk=document.createElement("a");lk.href=gUrl;lk.target="_blank";lk.rel="noopener";document.body.appendChild(lk);lk.click();lk.remove()}}if($('btn-find-dakar-photo'))$('btn-find-dakar-photo').addEventListener('click',()=>findDakarVisual(false));if($('item-annee'))$('item-annee').addEventListener('change',()=>{if($('item-categorie').value==='paris-dakar'&&($('item-serie-dakar')?.value||$('item-serie').value)==='Liste des engagés')findDakarVisual(true)});
  $('btn-fetch-url').addEventListener('click', async () => {
    const res = await WebScraperModule.extractFromUrl($('web-url-input').value.trim());
    if (res) fillForm(res);
  });

  $('item-photo-url').addEventListener('input', (e) => {
    const v = e.target.value.trim(), p = $('item-photo-preview');
    p.src = v; p.style.display = v ? 'block' : 'none';
  });

  $('btn-start-scan').addEventListener('click', () => {
    ScannerModule.startCamera((code) => { $('item-code-barre').value = code; $('api-query-input').value = code; runLookup(code); });
  });
  $('btn-stop-scan').addEventListener('click', () => ScannerModule.stopCamera());
  $('btn-scan-photo').addEventListener('click', () => $('input-scan-photo').click());
  $('input-scan-photo').addEventListener('change', (e) => {
    const file = e.target.files ? e.target.files.item(0) : null;
    if (!file) return;
    const cat = $('item-categorie').value;
    ScannerModule.scanFromFile(file,
      (code) => { $('item-code-barre').value = code; $('api-query-input').value = code; runLookup(code); },
cat === 'lego' ? (f) => LegoModule.extractSetNumberFromPhoto(f, (n) => { $('item-numero').value = n; $('api-query-input').value = n; runLookup(n); }) : null
);
e.target.value = '';
});
$('btn-api-search').addEventListener('click', () => runLookup($('api-query-input').value.trim()));
async function runLookup(q) {
if (!q) return;
const cat = $('item-categorie').value, div = $('search-results');
div.innerHTML = '';
let res = [];
if ((cat === 'bd' || cat === 'livre') || (cat === 'paris-dakar' && $('item-serie').value === 'Livres/Revue')) {
const clean = BDModule.cleanIsbn(q);
res = (clean.length === 10 || clean.length === 13) ? await BDModule.lookupByIsbn(clean) : await BDModule.lookupByTitle(q);
} else if (cat === 'santon') {
    res = await WebScraperModule.searchEscoffier(q);
  } else if (cat === 'lego') {
res = await LegoModule.searchBrickset(q);
}
if (!res.length) { ScannerModule.setStatus('Aucun résultat trouvé.', 'error'); return; }
if (/^[0-9Xx-]{4,17}$/.test(q.replace(/\s+/g, ""))) { fillForm(res.at(0)); ScannerModule.setStatus("Fiche remplie automatiquement (" + res.at(0).source + ") — autres choix :", "success"); }
  ScannerModule.setStatus(res.length + " résultat(s) — cliquez pour remplir :", "success");
div.innerHTML = res.map(function(r, i) { var img = r.photo_url ? "<img src=\"" + esc(r.photo_url) + "\" alt=\"\">" : ""; var tag = r.source.toLowerCase().replace(/\s+/g, ""); var sub = [r.serie, r.numero ? "#" + r.numero : "", r.auteur_marque, r.annee].filter(Boolean).join(" • "); return "<div class=\"search-result-item\" data-i=\"" + i + "\">" + img + "<div style=\"flex:1;min-width:0;\"><span class=\"source-tag source-" + tag + "\">" + esc(r.source) + "</span><strong style=\"display:block;font-size:14px;\">" + esc(r.titre) + "</strong><small style=\"color:#636366;\">" + esc(sub) + "</small></div></div>"; }).join("");
div.querySelectorAll('.search-result-item').forEach(el => el.addEventListener('click', () => {
const chosen = res.at(Number(el.dataset.i));
if (chosen) fillForm(chosen);
div.innerHTML = '';
}));
}
function fillForm(r) {
if (r.titre) $('item-titre').value = r.titre;
if (r.serie) $('item-serie').value = r.serie;
if (r.numero) $('item-numero').value = r.numero;
if (r.auteur_marque) $('item-auteur').value = r.auteur_marque;
if (r.editeur) $('item-editeur').value = r.editeur;
if (r.annee) $('item-annee').value = r.annee;
if (r.code_barre) $('item-code-barre').value = r.code_barre;
if (r.notes) $('item-notes').value = r.notes;
if (r.photo_url) { $('item-photo-url').value = r.photo_url; const p = $('item-photo-preview'); p.onerror = () => { p.style.display = 'none'; $('item-photo-url').value = ''; }; p.src = r.photo_url; p.style.display = 'block'; }
}
$('item-photo-file').addEventListener('change', (e) => {
const file = e.target.files ? e.target.files.item(0) : null;
if (!file) return;
const reader = new FileReader();
reader.onload = (ev) => {
const img = new Image();
img.onload = () => {
const c = document.createElement('canvas'), s = img.width > 800 ? 800 / img.width : 1;
c.width = img.width * s; c.height = img.height * s;
c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
const url = c.toDataURL('image/jpeg', 0.78);
$('item-photo-url').value = url;
const p = $('item-photo-preview'); p.src = url; p.style.display = 'block';
};
img.src = ev.target.result;
};
reader.readAsDataURL(file);
});
$('form-add-item').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    categorie: $('item-categorie').value,
    personne: ($('item-personne').value || $('active-personne').value || 'Moi').trim(),
    titre: $('item-titre').value.trim(),
    serie: $('item-serie').value.trim(),
    numero: $('item-numero').value.trim(),
    auteur_marque: $('item-auteur').value.trim(),
    editeur: $('item-editeur').value.trim(),
    annee: $('item-annee').value.trim(),
    code_barre: $('item-code-barre').value.trim(),
    photo_url: $('item-photo-url').value.trim(),
    notes: [($('item-etat')?.value ? 'État : ' + $('item-etat').value.trim() : ''), $('item-notes').value.trim()].filter(Boolean).join('\n')
  };
  let err = null;
  if (editingItemId) {
    const res = await sb.from('items').update(payload).eq('id', editingItemId);
    err = res.error;
  } else {
    payload.user_id = currentUser.id;
    const res = await sb.from('items').insert([payload]);
    err = res.error;
  }
  if (err) { alert('Erreur : ' + err.message); return; }
  editingItemId = null;
  await ScannerModule.stopCamera();
  $('modal-add').classList.remove('active');
  await loadData();
});

$('btn-edit-item').addEventListener('click', () => { setTimeout(() => { if ($('item-serie-dakar')) $('item-serie-dakar').value = $('item-serie').value || ''; if ($('item-serie-vehicule')) $('item-serie-vehicule').value = $('item-serie').value || ''; adaptForm(); }, 0);
  if (!currentDetailItem) return;
  const it = currentDetailItem;
  editingItemId = it.id;
  $('modal-detail').classList.remove('active');
  $('form-add-item').reset(); if ($('item-etat')) $('item-etat').value = '';
  $('search-results').innerHTML = '';
  $('scan-status').className = 'scan-status';
  const mh = document.querySelector('#modal-add .modal-header h2');
  if (mh) mh.textContent = 'Modifier l\'objet';
  $('item-categorie').value = it.categorie || 'bd';
  adaptForm();
  if ($('item-personne')) $('item-personne').value = it.personne || 'Moi';
  $('item-titre').value = it.titre || '';
  $('item-serie').value = it.serie || '';
  $('item-numero').value = it.numero || '';
  $('item-auteur').value = it.auteur_marque || '';
  $('item-editeur').value = it.editeur || '';
  $('item-annee').value = it.annee || '';
  $('item-code-barre').value = it.code_barre || '';
  const rawNotes = it.notes || '';
  const mEtat = rawNotes.match(/^État\s*:\s*([^\n]+)\n?/i);
  if ($('item-etat')) $('item-etat').value = mEtat ? mEtat[1].trim() : '';
  $('item-notes').value = mEtat ? rawNotes.replace(mEtat[0], '').trim() : rawNotes;
  $('item-photo-url').value = it.photo_url || '';
  const p = $('item-photo-preview');
  if (it.photo_url) { p.src = it.photo_url; p.style.display = 'block'; }
  else { p.style.display = 'none'; }
  if (typeof syncFormPersonneSelect === 'function') syncFormPersonneSelect(it.personne || '');
  $('modal-add').classList.add('active');
});

function openDetail(id) {
  const i = allItems.find(x => x.id === id);
  if (!i) return;
  currentDetailItem = i;
  const baseM = CATS[i.categorie] || CATS.bd, dm = i.categorie === 'paris-dakar' ? DAKAR_SUBCATS[i.serie] : null, m = dm ? { ...baseM, author: dm.author, editor: dm.editor, ref: dm.ref } : baseM;
  if ($('detail-title')) $('detail-title').textContent = i.titre || 'Détails';
  const photoHtml = i.photo_url ? '<div style="text-align:center;margin-bottom:14px;"><img src="' + esc(i.photo_url) + '" alt="" style="max-width:100%;max-height:260px;border-radius:10px;object-fit:contain;box-shadow:0 2px 10px rgba(0,0,0,0.12);"></div>' : '';
  $('detail-body').innerHTML =
    photoHtml +
    '<p><strong>Catégorie :</strong> ' + m.label + '</p>' +
    (i.serie ? '<p><strong>' + (i.categorie === 'paris-dakar' ? 'Sous-catégorie' : 'Série') + ' :</strong> ' + esc(i.serie) + '</p>' : '') +
    (i.numero ? '<p><strong>' + (dm?.num || m.num || 'Numéro') + ' :</strong> ' + (i.categorie === 'vehicule' ? '' : '#') + esc(i.numero) + '</p>' : '') +
    (i.auteur_marque ? '<p><strong>' + m.author + ' :</strong> ' + esc(i.auteur_marque) + '</p>' : '') +
    (i.editeur ? '<p><strong>' + m.editor + ' :</strong> ' + esc(i.editeur) + '</p>' : '') +
    (i.annee ? '<p><strong>' + (dm?.annee || 'Année') + ' :</strong> ' + esc(i.annee) + '</p>' : '') +
    (i.code_barre ? '<p><strong>' + m.ref + ' :</strong> ' + esc(i.code_barre) + '</p>' : '') +
    (i.notes ? '<p><strong>Notes :</strong> ' + esc(i.notes) + '</p>' : '');
  const isShared = currentUser && i.user_id && i.user_id !== currentUser.id;
  if ($('btn-edit-item')) $('btn-edit-item').style.display = isShared ? 'none' : 'inline-block';
  if ($('btn-delete-item')) $('btn-delete-item').style.display = isShared ? 'none' : 'inline-block';
  $('modal-detail').classList.add('active');
}

$('btn-delete-item').addEventListener('click', async () => {
  if (!currentDetailItem) return;
  await sb.from('items').delete().eq('id', currentDetailItem.id);
  $('modal-detail').classList.remove('active');
  await loadData();
});

document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
  ScannerModule.stopCamera();
  $(b.dataset.close).classList.remove('active');
}));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

const btnManageP = document.getElementById("btn-manage-personnes");
if (btnManageP) {
  btnManageP.onclick = () => {
    renderPersonnesList();
    document.getElementById("modal-personnes").classList.add("active");
  };
}

const formAddP = document.getElementById("form-add-personne");
if (formAddP) {
  formAddP.onsubmit = async (e) => {
    e.preventDefault();
    const inp = document.getElementById("new-personne-input");
    const nom = inp.value.trim();
    if (!nom) return;
    if (!allPersonnes.some(p => p.nom.toLowerCase() === nom.toLowerCase())) {
      await sb.from("personnes").insert([{ user_id: currentUser.id, nom }]);
    }
    inp.value = "";
    localStorage.setItem("selected_personne", nom);
    await loadData();
    renderPersonnesList();
  };
}

function renderPersonnesList(editingNom = null, confirmingDeleteNom = null) {
  const box = document.getElementById("personnes-list");
  if (!box) return;
  const noms = [...new Set([...allPersonnes.map(p => p.nom), ...allItems.map(i => i.personne)].filter(Boolean))];

  box.innerHTML = noms.map(nom => {
    const count = allItems.filter(i => i.personne === nom).length;
    const dbRec = allPersonnes.find(p => p.nom === nom);
    const dbId = dbRec ? dbRec.id : "";

    if (editingNom === nom) {
      return `
        <div class="detail-row" style="justify-content:space-between;align-items:center;gap:6px;">
          <input type="text" class="input-rename-p" value="${esc(nom)}" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #ccc;">
          <button type="button" class="btn-primary btn-save-rename" data-old="${esc(nom)}" data-id="${esc(dbId)}" style="padding:6px 10px;border:none;border-radius:6px;cursor:pointer;">OK</button>
          <button type="button" class="btn-secondary btn-cancel-p" style="padding:6px 10px;border:none;border-radius:6px;cursor:pointer;">Annuler</button>
        </div>`;
    }

    if (confirmingDeleteNom === nom) {
      return `
        <div class="detail-row" style="justify-content:space-between;align-items:center;gap:6px;background:#fff2f2;padding:8px;border-radius:8px;">
          <span style="font-size:0.9em;">Supprimer <strong>${esc(nom)}</strong> ?</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn-danger btn-confirm-del" data-nom="${esc(nom)}" data-id="${esc(dbId)}" style="padding:5px 10px;border:none;border-radius:6px;cursor:pointer;">Oui</button>
            <button type="button" class="btn-secondary btn-cancel-p" style="padding:5px 10px;border:none;border-radius:6px;cursor:pointer;">Non</button>
          </div>
        </div>`;
    }

    return `
      <div class="detail-row" style="justify-content:space-between;align-items:center;">
        <div><strong>${esc(nom)}</strong> <small style="color:#8e8e93;">(${count} objet${count > 1 ? "s" : ""})</small></div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn-secondary btn-edit-p" data-nom="${esc(nom)}" style="padding:4px 10px;border:none;border-radius:6px;cursor:pointer;">Renommer</button>
          <button type="button" class="btn-danger btn-del-p" data-nom="${esc(nom)}" style="padding:4px 10px;border:none;border-radius:6px;cursor:pointer;">Suppr.</button>
        </div>
      </div>`;
  }).join("");

  box.querySelectorAll(".btn-edit-p").forEach(btn => {
    btn.addEventListener("click", () => renderPersonnesList(btn.dataset.nom, null));
  });

  box.querySelectorAll(".btn-del-p").forEach(btn => {
    btn.addEventListener("click", () => renderPersonnesList(null, btn.dataset.nom));
  });

  box.querySelectorAll(".btn-cancel-p").forEach(btn => {
    btn.addEventListener("click", () => renderPersonnesList());
  });

  box.querySelectorAll(".btn-save-rename").forEach(btn => {
    btn.addEventListener("click", async () => {
      const row = btn.closest(".detail-row");
      const clean = row.querySelector(".input-rename-p").value.trim();
      const oldNom = btn.dataset.old;
      const dbId = btn.dataset.id;
      if (!clean || clean === oldNom) { renderPersonnesList(); return; }
      if (dbId) await sb.from("personnes").update({ nom: clean }).eq("id", dbId);
      else await sb.from("personnes").insert([{ user_id: currentUser.id, nom: clean }]);
      await sb.from("items").update({ personne: clean }).eq("personne", oldNom);
      if (localStorage.getItem("selected_personne") === oldNom) localStorage.setItem("selected_personne", clean);
      await loadData();
      renderPersonnesList();
    });
  });

  box.querySelectorAll(".btn-confirm-del").forEach(btn => {
    btn.addEventListener("click", async () => {
      const nom = btn.dataset.nom;
      const dbId = btn.dataset.id;
      const fallback = noms.find(n => n !== nom) || "";
      if (dbId) { const { error: delErr } = await sb.from("personnes").delete().eq("id", dbId); if (delErr) { alert("Suppression impossible : " + delErr.message); return; } }
      if (fallback) await sb.from("items").update({ personne: fallback }).eq("personne", nom);
      if (localStorage.getItem("selected_personne") === nom) localStorage.setItem("selected_personne", fallback || "");
      if (!fallback) {
        const mp = document.getElementById("modal-personnes");
        if (mp) mp.classList.remove("active");
      }
      await loadData();
      if (fallback) renderPersonnesList();
    });
  });
}



const btnManageSh = document.getElementById("btn-manage-partages");
if (btnManageSh) {
  btnManageSh.onclick = () => {
    renderPartagesList();
    document.getElementById("modal-partages").classList.add("active");
  };
}

const formAddSh = document.getElementById("form-add-partage");
if (formAddSh) {
  formAddSh.onsubmit = async (e) => {
    e.preventDefault();
    const cat = document.getElementById("partage-categorie").value;
    const email = document.getElementById("partage-email-input").value.trim().toLowerCase();
    if (!email || !cat) return;
    if (email === (currentUser.email || "").toLowerCase()) {
      alert("Vous ne pouvez pas partager une collection avec votre propre adresse email.");
      return;
    }
    const exists = allPartages.some(p => p.owner_id === currentUser.id && p.categorie === cat && p.shared_with_email.toLowerCase() === email);
    if (!exists) {
      const { error } = await sb.from("partages").insert([{
        owner_id: currentUser.id,
        owner_email: currentUser.email,
        shared_with_email: email,
        categorie: cat
      }]);
      if (error) { alert("Erreur : " + error.message); return; }
    }
    document.getElementById("partage-email-input").value = "";
    await loadData();
    renderPartagesList();
  };
}

function renderPartagesList() {
  const box = document.getElementById("partages-list");
  if (!box) return;
  const mine = allPartages.filter(p => p.owner_id === currentUser.id);
  const received = allPartages.filter(p => p.owner_id !== currentUser.id);
  let html = "";
  if (!mine.length) {
    html += `<p style="color:#8e8e93;font-size:13px;">Aucun partage actif pour le moment.</p>`;
  } else {
    html += mine.map(p => {
      const cLabel = (CATS[p.categorie]?.icon || "") + " " + (CATS[p.categorie]?.label || p.categorie);
      return `<div class="detail-row" style="justify-content:space-between;align-items:center;">
        <div><strong>${esc(cLabel)}</strong><br><small style="color:#636366;">Partagé avec : ${esc(p.shared_with_email)}</small></div>
        <button type="button" class="btn-danger btn-del-sh" data-id="${esc(p.id)}" style="padding:4px 10px;border:none;border-radius:6px;cursor:pointer;">Retirer</button>
      </div>`;
    }).join("");
  }
  if (received.length) {
    html += `<h3 style="font-size:15px;margin:14px 0 6px;">Collections partagées avec moi</h3>` + received.map(p => {
      const cLabel = (CATS[p.categorie]?.icon || "") + " " + (CATS[p.categorie]?.label || p.categorie);
      return `<div class="detail-row" style="justify-content:space-between;align-items:center;background:#f2f2f7;padding:8px;border-radius:8px;">
        <div><strong>${esc(cLabel)}</strong><br><small style="color:#636366;">De : ${esc(p.owner_email)} (Lecture seule)</small></div>
      </div>`;
    }).join("");
  }
  box.innerHTML = html;
  box.querySelectorAll(".btn-del-sh").forEach(btn => {
    btn.addEventListener("click", async () => {
      await sb.from("partages").delete().eq("id", btn.dataset.id);
      await loadData();
      renderPartagesList();
    });
  });
}

document.addEventListener("click", (e) => {
  if (e.target.closest("#btn-manage-partages")) {
    if (typeof renderPartagesList === "function") renderPartagesList();
    const m = document.getElementById("modal-partages");
    if (m) m.classList.add("active");
  }
});
initAuth();

})();

