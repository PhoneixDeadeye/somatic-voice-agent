/**
 * Soma - Internationalization (i18n) Module
 * Supports English and Hindi for guided nervous system reset
 */

const translations = {
    en: {
        // Header & Branding
        tagline: 'Calm your nervous system',
        ready: 'Ready',
        connected: 'Ready',
        listening: 'I\'m here',
        connecting: 'Preparing...',

        // Hero Section
        ready_to_begin: 'Ready to begin',
        take_moment: 'Take a moment to center yourself',
        try_saying: 'Try saying:',
        sample_phrase: '"I\'m feeling overwhelmed. I need a moment."',

        // Main Button
        start_session: 'Begin',
        stop_session: 'End',
        speak_now: 'Speak when ready...',
        tap_to_begin: 'Tap to begin',

        // Breathing Intents
        breathing_sleep: 'Sleep',
        breathing_focus: 'Focus',
        breathing_calm: 'Calm',
        breathing_intent: 'Breathing Intent',

        // Settings
        settings: 'Settings',
        customize: 'Customize your experience',
        voice_gender: 'Voice',
        language: 'Language',
        male: 'Male',
        female: 'Female',

        // Session
        session_started: 'Session started - speak when ready',
        session_ended: 'Session complete',

        // Transcript
        conversation: 'Conversation',
        silence_ok: 'Silence is okay...',
        start_journey: 'Start a session to begin your calming journey',

        // Toasts
        settings_applied: 'Settings saved',
        breathing_selected: 'breathing selected'
    },
    hi: {
        // Header & Branding
        tagline: 'अपने तंत्रिका तंत्र को शांत करें',
        ready: 'तैयार',
        connected: 'तैयार',
        listening: 'मैं यहाँ हूँ',
        connecting: 'तैयार हो रहा है...',

        // Hero Section
        ready_to_begin: 'शुरू करने के लिए तैयार',
        take_moment: 'एक पल के लिए खुद को केंद्रित करें',
        try_saying: 'यह कहके देखें:',
        sample_phrase: '"मैं बहुत तनाव में हूँ। मुझे एक पल चाहिए।"',

        // Main Button
        start_session: 'शुरू करें',
        stop_session: 'समाप्त',
        speak_now: 'जब तैयार हों, बोलें...',
        tap_to_begin: 'शुरू करने के लिए टैप करें',

        // Breathing Intents
        breathing_sleep: 'नींद',
        breathing_focus: 'ध्यान',
        breathing_calm: 'शांति',
        breathing_intent: 'साँस का इरादा',

        // Settings
        settings: 'सेटिंग्स',
        customize: 'अपना अनुभव अनुकूलित करें',
        voice_gender: 'आवाज़',
        language: 'भाषा',
        male: 'पुरुष',
        female: 'महिला',

        // Session
        session_started: 'सत्र शुरू - जब तैयार हों बोलें',
        session_ended: 'सत्र पूर्ण',

        // Transcript
        conversation: 'बातचीत',
        silence_ok: 'मौन ठीक है...',
        start_journey: 'अपनी शांत यात्रा शुरू करने के लिए सत्र शुरू करें',

        // Toasts
        settings_applied: 'सेटिंग्स सहेजी गईं',
        breathing_selected: 'साँस चुनी गई'
    }
};

// Current language
let currentLang = 'en';

/**
 * Get translation for a key
 */
function t(key) {
    return translations[currentLang]?.[key] || translations['en'][key] || key;
}

/**
 * Apply translations to all elements with data-i18n attribute
 */
function applyTranslations(lang) {
    currentLang = lang || 'en';

    // Update all elements with data-i18n attribute
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (translations[currentLang]?.[key]) {
            el.textContent = translations[currentLang][key];
        }
    });

    // Update placeholder text
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        const key = el.getAttribute('data-i18n-placeholder');
        if (translations[currentLang]?.[key]) {
            el.placeholder = translations[currentLang][key];
        }
    });

    // Update document lang attribute
    document.documentElement.lang = lang === 'hi' ? 'hi' : 'en';

    console.log(`🌐 Language set to: ${currentLang}`);
}

// Export for use in app.js
window.SomaI18n = {
    t,
    applyTranslations,
    translations,
    getCurrentLang: () => currentLang
};
