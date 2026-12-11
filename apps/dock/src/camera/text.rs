//! The camera's own text, in the Dock's resolved language.
use muelle_config::Language;

pub struct Text {
    pub title: &'static str,
    pub offline: &'static str,
    pub connecting: &'static str,
    /// The camera isn't set up: no console, key or camera chosen.
    pub setup: &'static str,
    pub unauthorized: &'static str,
    /// ui.com refused the key, through its connector.
    pub unauthorized_cloud: &'static str,
    pub certificate: &'static str,
    /// The chosen camera is not on the console anymore.
    pub missing: &'static str,
    pub unexpected: &'static str,
    pub open_settings: &'static str,
    pub open_window: &'static str,
    pub refresh: &'static str,
    pub settings: &'static str,
    pub remove: &'static str,
    pub on_top: &'static str,
    /// The window's live video button, and its badge while playing.
    pub live: &'static str,
    /// Live video can't be had from here: a snapshot a second instead.
    pub near_live: &'static str,
    /// Opens UniFi Protect's own site, to watch there.
    pub protect: &'static str,
}

pub fn text(language: Language) -> &'static Text {
    match language {
        Language::Es => &ES,
        Language::Fr => &FR,
        Language::Pt => &PT,
        Language::Ru => &RU,
        Language::Zh => &ZH,
        Language::Hi => &HI,
        Language::Ar => &AR,
        Language::Bn => &BN,
        Language::Ko => &KO,
        _ => &EN,
    }
}

const EN: Text = Text {
    title: "Camera",
    offline: "Offline",
    connecting: "Connecting…",
    setup: "Set up the camera in Settings.",
    unauthorized: "The console refused Muelle’s API key. Check it in Settings.",
    unauthorized_cloud: "ui.com refused Muelle’s API key. Check it in Settings.",
    certificate: "The console’s certificate changed. Connect again in Settings to trust it.",
    missing: "This camera isn’t on the console anymore. Choose one in Settings.",
    unexpected: "The console sent something Muelle can’t show.",
    open_settings: "Open Settings",
    open_window: "Open in a window",
    refresh: "Refresh now",
    settings: "Camera settings…",
    remove: "Remove from Dock",
    on_top: "Always on top",
    live: "Live",
    near_live: "Near-live",
    protect: "Watch in Protect",
};

const ES: Text = Text {
    title: "Cámara",
    offline: "Sin conexión",
    connecting: "Conectando…",
    setup: "Configura la cámara en Ajustes.",
    unauthorized: "La consola rechazó la clave de API de Muelle. Revísala en Ajustes.",
    unauthorized_cloud: "ui.com rechazó la clave de API de Muelle. Revísala en Ajustes.",
    certificate: "El certificado de la consola cambió. Vuelve a conectar en Ajustes para confiar en él.",
    missing: "Esta cámara ya no está en la consola. Elige otra en Ajustes.",
    unexpected: "La consola envió algo que Muelle no puede mostrar.",
    open_settings: "Abrir Ajustes",
    open_window: "Abrir en una ventana",
    refresh: "Actualizar ahora",
    settings: "Ajustes de la cámara…",
    remove: "Quitar del Dock",
    on_top: "Siempre visible",
    live: "En vivo",
    near_live: "Casi en vivo",
    protect: "Ver en Protect",
};

const FR: Text = Text {
    title: "Caméra",
    offline: "Hors ligne",
    connecting: "Connexion…",
    setup: "Configurez la caméra dans les Réglages.",
    unauthorized: "La console a refusé la clé d’API de Muelle. Vérifiez-la dans les Réglages.",
    unauthorized_cloud: "ui.com a refusé la clé d’API de Muelle. Vérifiez-la dans les Réglages.",
    certificate: "Le certificat de la console a changé. Reconnectez-vous dans les Réglages pour l’approuver.",
    missing: "Cette caméra n’est plus sur la console. Choisissez-en une dans les Réglages.",
    unexpected: "La console a envoyé quelque chose que Muelle ne peut pas afficher.",
    open_settings: "Ouvrir les Réglages",
    open_window: "Ouvrir dans une fenêtre",
    refresh: "Actualiser maintenant",
    settings: "Réglages de la caméra…",
    remove: "Retirer du Dock",
    on_top: "Toujours au premier plan",
    live: "En direct",
    near_live: "Quasi direct",
    protect: "Regarder dans Protect",
};

const PT: Text = Text {
    title: "Câmera",
    offline: "Offline",
    connecting: "Conectando…",
    setup: "Configure a câmera nas Configurações.",
    unauthorized: "O console recusou a chave de API do Muelle. Verifique-a nas Configurações.",
    unauthorized_cloud: "O ui.com recusou a chave de API do Muelle. Verifique-a nas Configurações.",
    certificate: "O certificado do console mudou. Conecte de novo nas Configurações para confiar nele.",
    missing: "Esta câmera não está mais no console. Escolha outra nas Configurações.",
    unexpected: "O console enviou algo que o Muelle não consegue mostrar.",
    open_settings: "Abrir Configurações",
    open_window: "Abrir em uma janela",
    refresh: "Atualizar agora",
    settings: "Configurações da câmera…",
    remove: "Remover do Dock",
    on_top: "Sempre visível",
    live: "Ao vivo",
    near_live: "Quase ao vivo",
    protect: "Ver no Protect",
};

const RU: Text = Text {
    title: "Камера",
    offline: "Не в сети",
    connecting: "Подключение…",
    setup: "Настройте камеру в Настройках.",
    unauthorized: "Консоль отклонила ключ API Muelle. Проверьте его в Настройках.",
    unauthorized_cloud: "ui.com отклонил ключ API Muelle. Проверьте его в Настройках.",
    certificate: "Сертификат консоли изменился. Подключитесь снова в Настройках, чтобы доверять ему.",
    missing: "Этой камеры больше нет на консоли. Выберите другую в Настройках.",
    unexpected: "Консоль прислала то, что Muelle не может показать.",
    open_settings: "Открыть Настройки",
    open_window: "Открыть в окне",
    refresh: "Обновить сейчас",
    settings: "Настройки камеры…",
    remove: "Убрать из Dock",
    on_top: "Поверх всех окон",
    live: "В эфире",
    near_live: "Почти в эфире",
    protect: "Смотреть в Protect",
};

const ZH: Text = Text {
    title: "摄像头",
    offline: "离线",
    connecting: "正在连接…",
    setup: "请在设置中设置摄像头。",
    unauthorized: "控制台拒绝了 Muelle 的 API 密钥。请在设置中检查。",
    unauthorized_cloud: "ui.com 拒绝了 Muelle 的 API 密钥。请在设置中检查。",
    certificate: "控制台的证书已更改。请在设置中重新连接以信任它。",
    missing: "此摄像头已不在控制台上。请在设置中另选一个。",
    unexpected: "控制台发送的内容 Muelle 无法显示。",
    open_settings: "打开设置",
    open_window: "在窗口中打开",
    refresh: "立即刷新",
    settings: "摄像头设置…",
    remove: "从程序坞中移除",
    on_top: "始终置顶",
    live: "直播",
    near_live: "准实时",
    protect: "在 Protect 中观看",
};

const HI: Text = Text {
    title: "कैमरा",
    offline: "ऑफ़लाइन",
    connecting: "कनेक्ट हो रहा है…",
    setup: "सेटिंग्स में कैमरा सेट करें।",
    unauthorized: "कंसोल ने Muelle की API कुंजी अस्वीकार कर दी। सेटिंग्स में इसे जाँचें।",
    unauthorized_cloud: "ui.com ने Muelle की API कुंजी अस्वीकार कर दी। सेटिंग्स में इसे जाँचें।",
    certificate: "कंसोल का प्रमाणपत्र बदल गया। उस पर भरोसा करने के लिए सेटिंग्स में फिर से कनेक्ट करें।",
    missing: "यह कैमरा अब कंसोल पर नहीं है। सेटिंग्स में कोई दूसरा चुनें।",
    unexpected: "कंसोल ने ऐसा कुछ भेजा जिसे Muelle नहीं दिखा सकता।",
    open_settings: "सेटिंग्स खोलें",
    open_window: "विंडो में खोलें",
    refresh: "अभी रीफ़्रेश करें",
    settings: "कैमरा सेटिंग्स…",
    remove: "डॉक से हटाएँ",
    on_top: "हमेशा सबसे ऊपर",
    live: "लाइव",
    near_live: "लगभग लाइव",
    protect: "Protect में देखें",
};

const AR: Text = Text {
    title: "الكاميرا",
    offline: "غير متصلة",
    connecting: "جارٍ الاتصال…",
    setup: "اضبط الكاميرا من الإعدادات.",
    unauthorized: "رفضت وحدة التحكم مفتاح API الخاص بـ Muelle. تحقّق منه في الإعدادات.",
    unauthorized_cloud: "رفض ui.com مفتاح API الخاص بـ Muelle. تحقّق منه في الإعدادات.",
    certificate: "تغيّرت شهادة وحدة التحكم. اتصل مجددًا من الإعدادات للوثوق بها.",
    missing: "لم تعد هذه الكاميرا على وحدة التحكم. اختر غيرها من الإعدادات.",
    unexpected: "أرسلت وحدة التحكم شيئًا لا يستطيع Muelle عرضه.",
    open_settings: "فتح الإعدادات",
    open_window: "فتح في نافذة",
    refresh: "تحديث الآن",
    settings: "إعدادات الكاميرا…",
    remove: "إزالة من Dock",
    on_top: "دائمًا في المقدمة",
    live: "مباشر",
    near_live: "شبه مباشر",
    protect: "المشاهدة في Protect",
};

const BN: Text = Text {
    title: "ক্যামেরা",
    offline: "অফলাইন",
    connecting: "সংযোগ হচ্ছে…",
    setup: "সেটিংসে ক্যামেরা সেট আপ করুন।",
    unauthorized: "কনসোল Muelle-এর API কী প্রত্যাখ্যান করেছে। সেটিংসে এটি দেখুন।",
    unauthorized_cloud: "ui.com Muelle-এর API কী প্রত্যাখ্যান করেছে। সেটিংসে এটি দেখুন।",
    certificate: "কনসোলের সার্টিফিকেট বদলেছে। এটিকে বিশ্বাস করতে সেটিংসে আবার সংযোগ করুন।",
    missing: "এই ক্যামেরা আর কনসোলে নেই। সেটিংসে অন্য একটি বেছে নিন।",
    unexpected: "কনসোল এমন কিছু পাঠিয়েছে যা Muelle দেখাতে পারে না।",
    open_settings: "সেটিংস খুলুন",
    open_window: "উইন্ডোতে খুলুন",
    refresh: "এখনই রিফ্রেশ করুন",
    settings: "ক্যামেরা সেটিংস…",
    remove: "ডক থেকে সরান",
    on_top: "সবসময় উপরে",
    live: "লাইভ",
    near_live: "প্রায় লাইভ",
    protect: "Protect-এ দেখুন",
};

const KO: Text = Text {
    title: "카메라",
    offline: "오프라인",
    connecting: "연결 중…",
    setup: "설정에서 카메라를 설정하세요.",
    unauthorized: "콘솔이 Muelle의 API 키를 거부했습니다. 설정에서 확인하세요.",
    unauthorized_cloud: "ui.com이 Muelle의 API 키를 거부했습니다. 설정에서 확인하세요.",
    certificate: "콘솔 인증서가 바뀌었습니다. 신뢰하려면 설정에서 다시 연결하세요.",
    missing: "이 카메라는 더 이상 콘솔에 없습니다. 설정에서 다른 카메라를 선택하세요.",
    unexpected: "콘솔이 Muelle에서 표시할 수 없는 내용을 보냈습니다.",
    open_settings: "설정 열기",
    open_window: "창에서 열기",
    refresh: "지금 새로 고침",
    settings: "카메라 설정…",
    remove: "독에서 제거",
    on_top: "항상 위에 표시",
    live: "라이브",
    near_live: "준실시간",
    protect: "Protect에서 보기",
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_language_has_every_text() {
        for language in [
            Language::En,
            Language::Es,
            Language::Fr,
            Language::Pt,
            Language::Ru,
            Language::Zh,
            Language::Hi,
            Language::Ar,
            Language::Bn,
            Language::Ko,
        ] {
            let t = text(language);
            for value in [
                t.title,
                t.offline,
                t.connecting,
                t.setup,
                t.unauthorized,
                t.unauthorized_cloud,
                t.certificate,
                t.missing,
                t.unexpected,
                t.open_settings,
                t.open_window,
                t.refresh,
                t.settings,
                t.remove,
                t.on_top,
                t.live,
                t.near_live,
                t.protect,
            ] {
                assert!(!value.trim().is_empty());
                assert!(!value.contains('&'), "no menu mnemonics: {value}");
            }
        }
    }
}
