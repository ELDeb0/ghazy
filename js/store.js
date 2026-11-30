/* =========================================================
   GHAZY AUTO — Firebase Firestore Store, Anti-Spam & Security Layer
   ========================================================= */

(function () {
  const CACHE_KEYS = {
    CARS: 'ghazy_cache_cars_v3',
    SETTINGS: 'ghazy_cache_settings_v3',
    RATE_LIMIT: 'ghazy_inq_rl_v1',
  };

  const PAGE_LOAD_TS = Date.now();
  let lastFormHoneypotValue = '';

  // Clean up legacy insecure localStorage keys if present
  try {
    localStorage.removeItem('ghazy_auto_inquiries_v1');
    localStorage.removeItem('ghazy_auto_admin_pin');
    localStorage.removeItem('ghazy_cache_cars_v2');
    localStorage.removeItem('ghazy_cache_settings_v2');
  } catch {}

  const labels = {
    bodyType: {
      sedan: 'سيدان',
      suv: 'SUV',
      hatchback: 'هاتشباك',
      coupe: 'كوبيه',
      pickup: 'بيك أب',
    },
    condition: {
      used: 'مستعملة',
      new: 'زيرو',
    },
    transmission: {
      automatic: 'أوتوماتيك',
      manual: 'مانيوال',
    },
    fuel: {
      petrol: 'بنزين',
      diesel: 'ديزل',
      hybrid: 'هايبرد',
      electric: 'كهرباء',
    },
    status: {
      available: 'متاحة',
      reserved: 'محجوزة',
      sold: 'مباعة',
    },
    kind: {
      question: 'عندي سؤال',
      testDrive: 'تجربة قيادة',
      sellCar: 'بيع عربية',
      other: 'أخرى',
    },
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function computeIntegrityHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  }

  function writeSignedCache(key, payload) {
    try {
      const serialized = JSON.stringify(payload);
      const sig = computeIntegrityHash(serialized + '::ghazy_guard_2026');
      localStorage.setItem(key, JSON.stringify({ sig, data: payload }));
    } catch {}
  }

  function readSignedCache(key) {
    try {
      const raw = JSON.parse(localStorage.getItem(key));
      if (!raw || typeof raw !== 'object' || !('data' in raw) || !raw.sig) return null;
      const expected = computeIntegrityHash(JSON.stringify(raw.data) + '::ghazy_guard_2026');
      if (raw.sig !== expected) {
        localStorage.removeItem(key);
        return null;
      }
      return raw.data;
    } catch {
      return null;
    }
  }

  function sanitizeText(str, maxLen = 500) {
    return String(str ?? '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g, '')
      .replace(/[<>]/g, '')
      .trim()
      .slice(0, maxLen);
  }

  function normalizeDigits(str) {
    return String(str ?? '')
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  }

  // Strip numbers & symbols from person name, keeping Arabic/English letters and single spaces
  function cleanPersonNameInput(raw) {
    return String(raw ?? '')
      .replace(/[^\u0621-\u064A\u0671-\u06D3a-zA-Z\s]/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^\s+/, '')
      .slice(0, 80);
  }

  // Require at least 2 words (letters only, no numbers)
  function validateFullName(rawName) {
    const rawStr = String(rawName ?? '');
    if (/[0-9٠-٩۰-۹]/.test(rawStr)) {
      return {
        valid: false,
        clean: '',
        error: 'الاسم يجب أن يحتوي على حروف فقط بدون أرقام.',
      };
    }

    const clean = cleanPersonNameInput(rawStr).trim();
    if (!clean) {
      return {
        valid: false,
        clean: '',
        error: 'من فضلك اكتب اسمك الثنائي (كلمتين على الأقل).',
      };
    }

    const words = clean.split(' ').filter(Boolean);
    if (words.length < 2) {
      return {
        valid: false,
        clean,
        error: 'من فضلك اكتب اسمك ثنائي على الأقل (الاسم الأول واسم العائلة).',
      };
    }

    if (words.some((w) => w.length < 2)) {
      return {
        valid: false,
        clean,
        error: 'كل جزء من الاسم يجب أن يتكون من حرفين على الأقل.',
      };
    }

    return { valid: true, clean, error: '' };
  }

  // Strict 11-digit Egyptian mobile number validation (010, 011, 012, 015)
  function validateEgyptPhone(rawPhone) {
    const normalized = normalizeDigits(rawPhone).replace(/[\s\-().]/g, '');
    if (!normalized) {
      return {
        valid: false,
        clean: '',
        error: 'من فضلك أدخل رقم الموبايل.',
      };
    }

    if (!/^\d+$/.test(normalized)) {
      return {
        valid: false,
        clean: '',
        error: 'رقم الموبايل يجب أن يحتوي على أرقام فقط.',
      };
    }

    if (!/^01[0125]/.test(normalized)) {
      return {
        valid: false,
        clean: '',
        error: 'رقم الموبايل المصري يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015.',
      };
    }

    if (normalized.length !== 11) {
      return {
        valid: false,
        clean: '',
        error: 'رقم الموبايل يجب أن يكون 11 رقم بالضبط.',
      };
    }

    // Reject dummy repeated digits like 01000000000 or 01111111111
    if (/^01[0125](\d)\1{7}$/.test(normalized)) {
      return {
        valid: false,
        clean: '',
        error: 'من فضلك أدخل رقم موبايل مصري صحيح.',
      };
    }

    return { valid: true, clean: normalized, error: '' };
  }

  function containsSuspiciousLinks(str) {
    return /(https?:\/\/|www\.|t\.me\/|bit\.ly|tinyurl\.com|\b[a-z0-9-]+\.(com|net|org|ru|xyz|info|biz|online|site)\b)/i.test(
      String(str || '')
    );
  }

  function sanitizeUrl(url, allowDataImage = false) {
    const val = String(url || '').trim();
    if (!val) return '';
    if (allowDataImage && /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
      return val.length <= 720000 ? val : '';
    }
    try {
      const parsed = new URL(val);
      return ['http:', 'https:'].includes(parsed.protocol) ? val : '';
    } catch {
      return '';
    }
  }

  function clampNumber(val, min, max, fallback = 0) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function sanitizeCar(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const allowedBody = ['sedan', 'suv', 'hatchback', 'coupe', 'pickup'];
    const allowedCond = ['used', 'new'];
    const allowedTrans = ['automatic', 'manual'];
    const allowedFuel = ['petrol', 'diesel', 'hybrid', 'electric'];
    const allowedStatus = ['available', 'reserved', 'sold'];

    const name = sanitizeText(src.name, 120);
    const brand = sanitizeText(src.brand, 60);
    const year = Math.round(clampNumber(src.year, 1980, 2032, new Date().getFullYear()));
    const price = Math.round(clampNumber(src.price, 0, 500000000, 0));

    const features = Array.isArray(src.features)
      ? src.features
          .slice(0, 40)
          .map((f) => ({ text: sanitizeText(typeof f === 'string' ? f : f && f.text, 140) }))
          .filter((f) => f.text)
      : [];

    const gallery = Array.isArray(src.gallery)
      ? src.gallery
          .slice(0, 15)
          .map((g) => ({
            url: sanitizeUrl(g && g.url ? g.url : g, true),
            alt: sanitizeText((g && g.alt) || name, 120),
          }))
          .filter((g) => g.url)
      : [];

    return {
      id: sanitizeText(src.id, 80) || 'car-' + Date.now(),
      slug: slugify(src.slug || `${brand}-${name}-${year}`),
      name,
      brand,
      year,
      price,
      negotiable: Boolean(src.negotiable),
      bodyType: allowedBody.includes(src.bodyType) ? src.bodyType : 'sedan',
      condition: allowedCond.includes(src.condition) ? src.condition : 'used',
      mileage: src.mileage == null || src.mileage === '' ? null : Math.round(clampNumber(src.mileage, 0, 5000000, 0)),
      transmission: allowedTrans.includes(src.transmission) ? src.transmission : 'automatic',
      fuel: allowedFuel.includes(src.fuel) ? src.fuel : 'petrol',
      engineCc: src.engineCc == null || src.engineCc === '' ? null : Math.round(clampNumber(src.engineCc, 0, 15000, 0)),
      color: sanitizeText(src.color, 50),
      status: allowedStatus.includes(src.status) ? src.status : 'available',
      featured: Boolean(src.featured),
      description: sanitizeText(src.description, 2500),
      features,
      imageUrl: sanitizeUrl(src.imageUrl, true),
      imageAlt: sanitizeText(src.imageAlt || name, 120),
      gallery,
      createdAt: sanitizeText(src.createdAt, 40) || new Date().toISOString(),
    };
  }

  function sanitizeSettings(raw) {
    const base = window.GHAZY_DEFAULTS && window.GHAZY_DEFAULTS.settings ? window.GHAZY_DEFAULTS.settings : {};
    const merged = Object.assign({}, base, raw || {});
    delete merged.adminPin;

    return {
      phone: sanitizeText(normalizeDigits(merged.phone), 30),
      whatsapp: normalizeDigits(merged.whatsapp).replace(/[^0-9]/g, '').slice(0, 20),
      address: sanitizeText(merged.address, 250),
      hours: sanitizeText(merged.hours, 120),
      ownerName: sanitizeText(merged.ownerName, 80),
      ownerNote: sanitizeText(merged.ownerNote, 600),
      mapUrl: sanitizeUrl(merged.mapUrl, false),
      facebook: sanitizeUrl(merged.facebook, false),
      instagram: sanitizeUrl(merged.instagram, false),
    };
  }

  function readCachedCars() {
    const cached = readSignedCache(CACHE_KEYS.CARS);
    if (Array.isArray(cached) && cached.length) {
      return cached.map(sanitizeCar);
    }
    const defaults = window.GHAZY_DEFAULTS && Array.isArray(window.GHAZY_DEFAULTS.cars) ? window.GHAZY_DEFAULTS.cars : [];
    return clone(defaults).map(sanitizeCar);
  }

  function readCachedSettings() {
    const cached = readSignedCache(CACHE_KEYS.SETTINGS);
    if (cached && typeof cached === 'object') {
      return sanitizeSettings(cached);
    }
    const defaults = window.GHAZY_DEFAULTS && window.GHAZY_DEFAULTS.settings ? window.GHAZY_DEFAULTS.settings : {};
    return sanitizeSettings(defaults);
  }

  const state = {
    cars: readCachedCars(),
    settings: readCachedSettings(),
    inquiries: [], // Stored in memory only when Admin is authenticated (never in localStorage)
    user: null,
    firebaseReady: false,
    authReady: false,
    db: null,
    auth: null,
    unsubInquiries: null,
    authListeners: [],
  };

  function emitChange(type) {
    window.dispatchEvent(new CustomEvent('ghazy:data-changed', { detail: { type } }));
  }

  function isFirebaseConfigured() {
    const cfg = window.GHAZY_FIREBASE_CONFIG;
    return Boolean(cfg && cfg.apiKey && cfg.apiKey !== 'YOUR_API_KEY' && cfg.projectId);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  async function initFirebase() {
    if (!isFirebaseConfigured()) {
      console.warn('GhazyStore: Firebase config is missing. Running in local fallback mode.');
      state.authReady = true;
      notifyAuthListeners();
      return;
    }

    try {
      const base = 'https://www.gstatic.com/firebasejs/10.14.1';
      await loadScript(`${base}/firebase-app-compat.js`);
      await loadScript(`${base}/firebase-auth-compat.js`);
      await loadScript(`${base}/firebase-firestore-compat.js`);

      if (!window.firebase.apps.length) {
        window.firebase.initializeApp(window.GHAZY_FIREBASE_CONFIG);
      }

      state.db = window.firebase.firestore();
      state.auth = window.firebase.auth();
      state.firebaseReady = true;

      // 1. Real-time Cars Listener (Public Read)
      state.db.collection('cars').onSnapshot(
        (snapshot) => {
          if (!snapshot.empty) {
            const list = [];
            snapshot.forEach((doc) => {
              list.push(sanitizeCar(Object.assign({ id: doc.id }, doc.data())));
            });
            list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            state.cars = list;
            writeSignedCache(CACHE_KEYS.CARS, list);
            emitChange('cars');
          }
        },
        (err) => console.error('Cars snapshot error:', err)
      );

      // 2. Real-time Settings Listener (Public Read)
      state.db.collection('settings').doc('general').onSnapshot(
        (doc) => {
          if (doc.exists) {
            const clean = sanitizeSettings(doc.data());
            state.settings = clean;
            writeSignedCache(CACHE_KEYS.SETTINGS, clean);
            emitChange('settings');
          }
        },
        (err) => console.error('Settings snapshot error:', err)
      );

      // 3. Auth State & Admin-Only Real-Time Inquiries Listener
      state.auth.onAuthStateChanged((user) => {
        state.user = user || null;
        state.authReady = true;

        if (state.unsubInquiries) {
          state.unsubInquiries();
          state.unsubInquiries = null;
        }

        if (user) {
          let initialLoadDone = false;
          const knownIds = new Set();

          state.unsubInquiries = state.db.collection('inquiries').onSnapshot(
            (snapshot) => {
              const list = [];
              const newlyArrived = [];

              snapshot.forEach((doc) => {
                const item = Object.assign({ id: doc.id }, doc.data());
                list.push(item);
                if (initialLoadDone && !knownIds.has(doc.id) && item.status === 'new') {
                  newlyArrived.push(item);
                }
                knownIds.add(doc.id);
              });

              list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
              state.inquiries = list;
              emitChange('inquiries');

              if (initialLoadDone && newlyArrived.length > 0) {
                window.dispatchEvent(
                  new CustomEvent('ghazy:new-inquiry', {
                    detail: { items: newlyArrived },
                  })
                );
              }
              initialLoadDone = true;
            },
            (err) => console.error('Inquiries snapshot error:', err)
          );
        } else {
          state.inquiries = [];
          emitChange('inquiries');
        }

        notifyAuthListeners();
      });
    } catch (err) {
      console.error('Firebase initialization failed:', err);
      state.authReady = true;
      notifyAuthListeners();
    }
  }

  function notifyAuthListeners() {
    state.authListeners.forEach((cb) => {
      try {
        cb(state.user);
      } catch {}
    });
  }

  function onAuthChange(cb) {
    state.authListeners.push(cb);
    if (state.authReady) cb(state.user);
  }

  function assertAdminAuthorized() {
    if (state.firebaseReady && !state.user) {
      throw new Error('غير مصرح بهذه العملية: يجب تسجيل الدخول بحساب الإدارة أولاً');
    }
  }

  async function loginAdmin(email, password) {
    if (!state.firebaseReady) throw new Error('Firebase غير مُفعّل بعد في ملف firebase-config.js');
    return state.auth.signInWithEmailAndPassword(String(email || '').trim(), String(password || ''));
  }

  async function logoutAdmin() {
    if (!state.firebaseReady) return;
    return state.auth.signOut();
  }

  async function resetAdminPassword(email) {
    if (!state.firebaseReady) throw new Error('Firebase غير مُفعّل بعد');
    return state.auth.sendPasswordResetEmail(String(email || '').trim());
  }

  function getCars() {
    return state.cars;
  }

  function getCarBySlug(slug) {
    const cars = getCars();
    if (!slug) return cars[0] || null;
    return cars.find((c) => c.slug === slug) || null;
  }

  async function upsertCar(carData) {
    assertAdminAuthorized();
    const clean = sanitizeCar(Object.assign({}, carData));
    if (!clean.name || !clean.brand) {
      throw new Error('اسم السيارة والماركة مطلوبان');
    }

    if (state.firebaseReady && state.user) {
      await state.db.collection('cars').doc(clean.id).set(clean);
    } else {
      const idx = state.cars.findIndex((c) => c.id === clean.id);
      if (idx !== -1) state.cars[idx] = clean;
      else state.cars.unshift(clean);
      writeSignedCache(CACHE_KEYS.CARS, state.cars);
      emitChange('cars');
    }
    return clean;
  }

  async function deleteCar(carId) {
    assertAdminAuthorized();
    const safeId = sanitizeText(carId, 80);
    if (!safeId) return;

    if (state.firebaseReady && state.user) {
      await state.db.collection('cars').doc(safeId).delete();
    } else {
      state.cars = state.cars.filter((c) => c.id !== safeId);
      writeSignedCache(CACHE_KEYS.CARS, state.cars);
      emitChange('cars');
    }
  }

  async function saveCars(cars) {
    assertAdminAuthorized();
    const cleaned = (Array.isArray(cars) ? cars : []).map(sanitizeCar);
    if (state.firebaseReady && state.user) {
      const batch = state.db.batch();
      cleaned.forEach((car) => {
        const ref = state.db.collection('cars').doc(car.id);
        batch.set(ref, car);
      });
      await batch.commit();
    } else {
      state.cars = cleaned;
      writeSignedCache(CACHE_KEYS.CARS, cleaned);
      emitChange('cars');
    }
  }

  function getSettings() {
    return state.settings;
  }

  async function saveSettings(settings) {
    assertAdminAuthorized();
    const clean = sanitizeSettings(settings);
    if (state.firebaseReady && state.user) {
      await state.db.collection('settings').doc('general').set(clean, { merge: true });
    } else {
      state.settings = clean;
      writeSignedCache(CACHE_KEYS.SETTINGS, clean);
      emitChange('settings');
    }
  }

  function getInquiries() {
    return state.inquiries;
  }

  function readRateLimitState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CACHE_KEYS.RATE_LIMIT));
      if (parsed && Array.isArray(parsed.timestamps)) {
        return {
          timestamps: parsed.timestamps.filter((t) => Number.isFinite(t)),
          recentHashes: Array.isArray(parsed.recentHashes) ? parsed.recentHashes : [],
        };
      }
    } catch {}
    return { timestamps: [], recentHashes: [] };
  }

  function writeRateLimitState(rlState) {
    try {
      localStorage.setItem(CACHE_KEYS.RATE_LIMIT, JSON.stringify(rlState));
    } catch {}
  }

  async function addInquiry(data) {
    const allowedKinds = ['question', 'testDrive', 'sellCar', 'other'];
    const kind = allowedKinds.includes(data && data.kind) ? data.kind : 'question';
    const isAdminLoggedIn = Boolean(state.user);

    // 1. Silent Honeypot trap for bots (when not logged in as admin)
    if (!isAdminLoggedIn) {
      const hpField = document.querySelector('input[name="ghazy_hp_field"]');
      const hpVal = (hpField && hpField.value) || lastFormHoneypotValue || (data && data._hp) || '';
      if (String(hpVal).trim() !== '') {
        await new Promise((r) => setTimeout(r, 450));
        return { id: 'inq-' + Date.now(), status: 'new' };
      }

      // 2. Human interaction speed check (bots submit in < 1.5s)
      if (Date.now() - PAGE_LOAD_TS < 1500) {
        throw new Error('يرجى الانتظار لحظة قبل إرسال الطلب.');
      }

      // 3. Rate limit check (60s cooldown + max 5 per hour)
      const now = Date.now();
      const oneHourAgo = now - 60 * 60 * 1000;
      const rl = readRateLimitState();
      const recentHour = rl.timestamps.filter((t) => t > oneHourAgo);

      if (recentHour.length > 0 && now - recentHour[recentHour.length - 1] < 60 * 1000) {
        throw new Error('تم استلام طلبك بالفعل، يرجى الانتظار دقيقة قبل إرسال طلب جديد.');
      }
      if (recentHour.length >= 5) {
        throw new Error('تم الوصول للحد الأقصى للطلبات في الساعة، يمكنك مراسلتنا مباشرة على واتساب.');
      }
    }

    const nameCheck = validateFullName(data && data.name);
    const phoneCheck = validateEgyptPhone(data && data.phone);
    const carId = sanitizeText(data && data.carId, 60);
    const carName = sanitizeText(data && data.carName, 120);
    const preferredTime = sanitizeText(data && data.preferredTime, 80);
    const message = sanitizeText(data && data.message, 1500);

    if (!nameCheck.valid) {
      throw new Error(nameCheck.error);
    }

    if (!phoneCheck.valid) {
      throw new Error(phoneCheck.error);
    }

    if (!isAdminLoggedIn) {
      if (containsSuspiciousLinks(nameCheck.clean) || containsSuspiciousLinks(carName) || containsSuspiciousLinks(message)) {
        throw new Error('غير مسموح بإرسال روابط داخل نموذج التواصل.');
      }

      // 4. Duplicate payload guard (10 minutes)
      const payloadHash = computeIntegrityHash(`${phoneCheck.clean}|${kind}|${carId}|${message}`);
      const rl = readRateLimitState();
      const tenMinsAgo = Date.now() - 10 * 60 * 1000;
      const activeHashes = rl.recentHashes.filter((h) => h && h.ts > tenMinsAgo);
      if (activeHashes.some((h) => h.hash === payloadHash)) {
        throw new Error('تم إرسال نفس هذا الطلب منذ قليل، سنتواصل معك في أقرب وقت.');
      }
    }

    const item = {
      name: nameCheck.clean,
      phone: phoneCheck.clean,
      kind,
      carId,
      carName,
      preferredTime,
      message,
      status: 'new',
      createdAt: new Date().toISOString(),
    };

    if (state.firebaseReady) {
      const docRef = await state.db.collection('inquiries').add(item);

      if (!isAdminLoggedIn) {
        const now = Date.now();
        const rl = readRateLimitState();
        const recentHour = rl.timestamps.filter((t) => t > now - 60 * 60 * 1000);
        const activeHashes = rl.recentHashes.filter((h) => h && h.ts > now - 10 * 60 * 1000);
        const payloadHash = computeIntegrityHash(`${phoneCheck.clean}|${kind}|${carId}|${message}`);
        recentHour.push(now);
        activeHashes.push({ hash: payloadHash, ts: now });
        writeRateLimitState({ timestamps: recentHour, recentHashes: activeHashes });
      }

      return Object.assign({ id: docRef.id }, item);
    } else {
      const fallback = Object.assign({ id: 'inq-' + Date.now() }, item);
      state.inquiries.unshift(fallback);
      emitChange('inquiries');
      return fallback;
    }
  }

  async function updateInquiryStatus(id, status) {
    assertAdminAuthorized();
    if (!['new', 'contacted', 'completed'].includes(status)) return;
    const safeId = sanitizeText(id, 80);
    if (state.firebaseReady && state.user && safeId) {
      await state.db.collection('inquiries').doc(safeId).update({ status });
    }
  }

  async function deleteInquiry(id) {
    assertAdminAuthorized();
    const safeId = sanitizeText(id, 80);
    if (state.firebaseReady && state.user && safeId) {
      await state.db.collection('inquiries').doc(safeId).delete();
    }
  }

  async function seedDefaultsToFirebase() {
    assertAdminAuthorized();
    if (!state.firebaseReady || !state.user) {
      throw new Error('يجب تسجيل الدخول كأدمن وتفعيل إعدادات Firebase أولاً');
    }
    const batch = state.db.batch();
    window.GHAZY_DEFAULTS.cars.forEach((car, index) => {
      const clean = sanitizeCar(
        Object.assign({}, car, {
          createdAt: new Date(Date.now() - index * 60000).toISOString(),
        })
      );
      batch.set(state.db.collection('cars').doc(clean.id), clean);
    });
    batch.set(
      state.db.collection('settings').doc('general'),
      sanitizeSettings(window.GHAZY_DEFAULTS.settings)
    );
    await batch.commit();
  }

  // ==================== CUSTOM THEMED CONFIRM DIALOG ====================
  function ensureConfirmModal() {
    if (document.getElementById('ghazyConfirmBackdrop')) return;

    const style = document.createElement('style');
    style.id = 'ghazyConfirmStyles';
    style.textContent = `
      .ghazy-confirm-backdrop {
        position: fixed;
        inset: 0;
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: rgba(20, 22, 26, 0.65);
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
        opacity: 0;
        visibility: hidden;
        transition: opacity 0.22s ease, visibility 0.22s ease;
        direction: rtl;
        font-family: 'Tajawal', sans-serif;
      }
      .ghazy-confirm-backdrop.is-open {
        opacity: 1;
        visibility: visible;
      }
      .ghazy-confirm-dialog {
        width: 100%;
        max-width: 420px;
        overflow: hidden;
        background: var(--color-paper, #f5f3ef);
        color: var(--color-ink, #14161a);
        border: 2px solid rgba(20, 22, 26, 0.16);
        border-radius: 28px;
        box-shadow: 0 26px 55px -18px rgba(20, 22, 26, 0.55);
        transform: translateY(14px) scale(0.96);
        transition: transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
        text-align: center;
      }
      .ghazy-confirm-backdrop.is-open .ghazy-confirm-dialog {
        transform: translateY(0) scale(1);
      }
      .ghazy-confirm-body {
        padding: 26px 26px 28px;
      }
      .ghazy-confirm-badge {
        width: 56px;
        height: 56px;
        margin: 0 auto 14px;
        border-radius: 9999px;
        display: grid;
        place-items: center;
        background: var(--color-olive, #2b332a);
        color: var(--color-honey, #d9b977);
        box-shadow: 0 0 0 4px var(--color-paper, #f5f3ef), 0 0 0 6px rgba(43, 51, 42, 0.25);
      }
      .ghazy-confirm-dialog.is-danger .ghazy-confirm-badge {
        background: var(--color-clay, #b85032);
        color: var(--color-paper, #f5f3ef);
        box-shadow: 0 0 0 4px var(--color-paper, #f5f3ef), 0 0 0 6px rgba(184, 80, 50, 0.28);
      }
      .ghazy-confirm-subtitle {
        margin: 0;
        font-family: 'Aref Ruqaa', serif;
        font-size: 1.35rem;
        line-height: 1.3;
        color: var(--color-clay, #b85032);
      }
      .ghazy-confirm-title {
        margin: 4px 0 10px;
        font-family: 'Cairo', sans-serif;
        font-size: 1.35rem;
        font-weight: 900;
        line-height: 1.35;
        color: var(--color-ink, #14161a);
      }
      .ghazy-confirm-message {
        margin: 0 0 24px;
        font-size: 0.95rem;
        line-height: 1.65;
        color: rgba(20, 22, 26, 0.76);
      }
      .ghazy-confirm-actions {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
      }
      .ghazy-confirm-btn {
        appearance: none;
        flex: 1;
        border: 2px solid transparent;
        border-radius: 9999px;
        padding: 11px 20px;
        font-family: 'Cairo', sans-serif;
        font-size: 0.95rem;
        font-weight: 800;
        cursor: pointer;
        transition: background-color 0.18s ease, color 0.18s ease, border-color 0.18s ease, transform 0.12s ease;
      }
      .ghazy-confirm-btn:active {
        transform: scale(0.97);
      }
      .ghazy-confirm-btn-cancel {
        background: #ffffff;
        color: var(--color-ink, #14161a);
        border-color: rgba(20, 22, 26, 0.16);
      }
      .ghazy-confirm-btn-cancel:hover {
        background: var(--color-sand, #ebe5d8);
        border-color: rgba(20, 22, 26, 0.28);
      }
      .ghazy-confirm-btn-ok {
        background: var(--color-olive, #2b332a);
        color: var(--color-paper, #f5f3ef);
      }
      .ghazy-confirm-btn-ok:hover {
        background: var(--color-clay, #b85032);
      }
      .ghazy-confirm-dialog.is-danger .ghazy-confirm-btn-ok {
        background: var(--color-clay, #b85032);
        color: var(--color-paper, #f5f3ef);
      }
      .ghazy-confirm-dialog.is-danger .ghazy-confirm-btn-ok:hover {
        background: #9a3e23;
      }
    `;
    document.head.appendChild(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ghazyConfirmBackdrop';
    backdrop.className = 'ghazy-confirm-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'ghazyConfirmTitle');
    backdrop.innerHTML = `
      <div class="ghazy-confirm-dialog" id="ghazyConfirmDialog">
        <div class="tread h-3.5 w-full" aria-hidden="true"></div>
        <div class="ghazy-confirm-body">
          <div class="ghazy-confirm-badge" id="ghazyConfirmBadge" aria-hidden="true"></div>
          <p class="ghazy-confirm-subtitle" id="ghazyConfirmSubtitle"></p>
          <h3 class="ghazy-confirm-title" id="ghazyConfirmTitle"></h3>
          <p class="ghazy-confirm-message" id="ghazyConfirmMessage"></p>
          <div class="ghazy-confirm-actions">
            <button type="button" class="ghazy-confirm-btn ghazy-confirm-btn-ok" id="ghazyConfirmOk">تأكيد</button>
            <button type="button" class="ghazy-confirm-btn ghazy-confirm-btn-cancel" id="ghazyConfirmCancel">إلغاء</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
  }

  function showConfirmDialog(options = {}) {
    const opts = typeof options === 'string' ? { message: options } : options;
    const {
      subtitle = opts.danger !== false ? 'تأكيد الحذف' : 'تنبيه الإدارة',
      title = 'تأكيد الإجراء',
      message = 'هل أنت متأكد من المتابعة؟',
      confirmText = opts.danger !== false ? 'حذف نهائي' : 'تأكيد',
      cancelText = 'إلغاء',
      danger = true,
    } = opts;

    ensureConfirmModal();

    const backdrop = document.getElementById('ghazyConfirmBackdrop');
    const dialog = document.getElementById('ghazyConfirmDialog');
    const badgeEl = document.getElementById('ghazyConfirmBadge');
    const subEl = document.getElementById('ghazyConfirmSubtitle');
    const titleEl = document.getElementById('ghazyConfirmTitle');
    const msgEl = document.getElementById('ghazyConfirmMessage');
    const okBtn = document.getElementById('ghazyConfirmOk');
    const cancelBtn = document.getElementById('ghazyConfirmCancel');

    dialog.classList.toggle('is-danger', Boolean(danger));
    subEl.textContent = subtitle;
    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;

    badgeEl.innerHTML = danger
      ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`
      : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"></path><path d="M12 17h.01"></path><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path></svg>`;

    return new Promise((resolve) => {
      const cleanup = (result) => {
        backdrop.classList.remove('is-open');
        okBtn.removeEventListener('click', onConfirm);
        cancelBtn.removeEventListener('click', onCancel);
        backdrop.removeEventListener('click', onBackdropClick);
        document.removeEventListener('keydown', onKeyDown);
        resolve(result);
      };

      const onConfirm = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onBackdropClick = (e) => {
        if (e.target === backdrop) cleanup(false);
      };
      const onKeyDown = (e) => {
        if (e.key === 'Escape') cleanup(false);
      };

      okBtn.addEventListener('click', onConfirm);
      cancelBtn.addEventListener('click', onCancel);
      backdrop.addEventListener('click', onBackdropClick);
      document.addEventListener('keydown', onKeyDown);

      requestAnimationFrame(() => {
        backdrop.classList.add('is-open');
        cancelBtn.focus();
      });
    });
  }

  // ==================== AUTOMATIC FORM & INPUT GUARDS ====================
  function findFormInputs(form) {
    const phoneInput = form.querySelector(
      'input[type="tel"], input[name*="phone" i], input[id*="phone" i], input[placeholder*="01"], input[placeholder*="موبايل"], input[placeholder*="تليفون"]'
    );
    if (!phoneInput) return { nameInput: null, phoneInput: null };

    let nameInput = form.querySelector(
      'input[name="name"], input[name*="name" i]:not([name*="car" i]), input[id*="name" i]:not([id*="car" i]), input[placeholder*="اسم"]'
    );

    if (!nameInput) {
      const candidates = Array.from(form.querySelectorAll('input[type="text"], input:not([type])'));
      nameInput =
        candidates.find((inp) => {
          if (inp === phoneInput || inp.name === 'ghazy_hp_field') return false;
          const labelText = (inp.closest('label')?.textContent || '') + ' ' + (inp.placeholder || '');
          return labelText.includes('اسم') && !labelText.includes('عربية') && !labelText.includes('سيارة');
        }) || null;
    }

    return { nameInput, phoneInput };
  }

  function bindFormSecurityAndValidation() {
    const isAdminPage = Boolean(document.getElementById('loginGate'));

    document.querySelectorAll('form').forEach((form) => {
      if (form.dataset.ghazyGuardAttached === '1') return;
      if (form.id === 'loginForm' || form.id === 'carForm' || form.id === 'settingsForm') return;
      form.dataset.ghazyGuardAttached = '1';

      // 1. Attach invisible honeypot trap on public pages
      if (!isAdminPage && !form.querySelector('input[name="ghazy_hp_field"]')) {
        const hp = document.createElement('input');
        hp.type = 'text';
        hp.name = 'ghazy_hp_field';
        hp.tabIndex = -1;
        hp.autocomplete = 'off';
        hp.setAttribute('aria-hidden', 'true');
        hp.style.cssText =
          'position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;';
        form.appendChild(hp);

        form.addEventListener(
          'submit',
          () => {
            lastFormHoneypotValue = hp.value || '';
          },
          true
        );
      }

      // 2. Bind strict Name (2+ words, no numbers) & Egyptian Phone (max 11 digits) guards
      const { nameInput, phoneInput } = findFormInputs(form);

      if (nameInput) {
        nameInput.setAttribute('required', 'required');
        nameInput.setAttribute('maxlength', '80');
        nameInput.setAttribute('autocomplete', 'name');
        if (!nameInput.placeholder || nameInput.placeholder === 'اسمك') {
          nameInput.placeholder = 'الاسم الثنائي (مثال: أحمد محمد)';
        }

        const syncNameValidity = () => {
          const cleaned = cleanPersonNameInput(nameInput.value);
          if (nameInput.value !== cleaned) {
            nameInput.value = cleaned;
          }
          const res = validateFullName(nameInput.value);
          nameInput.setCustomValidity(res.valid ? '' : res.error);
        };

        nameInput.addEventListener('input', syncNameValidity);
        nameInput.addEventListener('blur', () => {
          nameInput.value = cleanPersonNameInput(nameInput.value).trim();
          syncNameValidity();
        });
        nameInput.addEventListener('invalid', syncNameValidity);
      }

      if (phoneInput) {
        phoneInput.setAttribute('required', 'required');
        phoneInput.setAttribute('maxlength', '11');
        phoneInput.setAttribute('inputmode', 'numeric');
        phoneInput.setAttribute('pattern', '01[0125][0-9]{8}');
        phoneInput.setAttribute('autocomplete', 'tel-national');

        const syncPhoneValidity = () => {
          const digitsOnly = normalizeDigits(phoneInput.value)
            .replace(/\D/g, '')
            .slice(0, 11);
          if (phoneInput.value !== digitsOnly) {
            phoneInput.value = digitsOnly;
          }
          const res = validateEgyptPhone(phoneInput.value);
          phoneInput.setCustomValidity(res.valid ? '' : res.error);
        };

        phoneInput.addEventListener('input', syncPhoneValidity);
        phoneInput.addEventListener('blur', syncPhoneValidity);
        phoneInput.addEventListener('invalid', syncPhoneValidity);
      }

      // 3. Capture-phase submit guard to block invalid submissions before any handler runs
      if (nameInput || phoneInput) {
        form.addEventListener(
          'submit',
          (e) => {
            if (nameInput) {
              nameInput.value = cleanPersonNameInput(nameInput.value).trim();
              const nameRes = validateFullName(nameInput.value);
              nameInput.setCustomValidity(nameRes.valid ? '' : nameRes.error);
              if (!nameRes.valid) {
                e.preventDefault();
                e.stopImmediatePropagation();
                nameInput.reportValidity();
                return;
              }
            }

            if (phoneInput) {
              const digitsOnly = normalizeDigits(phoneInput.value)
                .replace(/\D/g, '')
                .slice(0, 11);
              phoneInput.value = digitsOnly;
              const phoneRes = validateEgyptPhone(digitsOnly);
              phoneInput.setCustomValidity(phoneRes.valid ? '' : phoneRes.error);
              if (!phoneRes.valid) {
                e.preventDefault();
                e.stopImmediatePropagation();
                phoneInput.reportValidity();
                return;
              }
            }
          },
          true
        );
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindFormSecurityAndValidation);
  } else {
    bindFormSecurityAndValidation();
  }

  const formObserver = new MutationObserver(bindFormSecurityAndValidation);
  if (document.documentElement) {
    formObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  function formatPrice(n) {
    if (n == null || isNaN(Number(n))) return '—';
    return new Intl.NumberFormat('ar-EG').format(Number(n));
  }

  function formatKm(n) {
    if (n == null || n === '' || isNaN(Number(n))) return null;
    return `${new Intl.NumberFormat('ar-EG').format(Number(n))} كم`;
  }

  function whatsappLink(number, text) {
    const clean = normalizeDigits(number || '201012345678').replace(/[^0-9]/g, '');
    const msg = text ? `?text=${encodeURIComponent(text)}` : '';
    return `https://wa.me/${clean}${msg}`;
  }

  function slugify(str) {
    return (
      String(str || '')
        .trim()
        .toLowerCase()
        .replace(/[^\w\u0600-\u06FF\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-') || 'car-' + Date.now()
    );
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  initFirebase();

  window.GhazyStore = {
    labels,
    isFirebaseConfigured,
    onAuthChange,
    loginAdmin,
    logoutAdmin,
    resetAdminPassword,
    getCars,
    getCarBySlug,
    upsertCar,
    deleteCar,
    saveCars,
    getSettings,
    saveSettings,
    getInquiries,
    addInquiry,
    updateInquiryStatus,
    deleteInquiry,
    seedDefaultsToFirebase,
    confirm: showConfirmDialog,
    sanitizeUrl,
    sanitizeText,
    validateFullName,
    validateEgyptPhone,
    formatPrice,
    formatKm,
    whatsappLink,
    slugify,
    escapeHtml,
  };
})();