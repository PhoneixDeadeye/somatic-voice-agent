/**
 * Somatic Voice Agent - Complete Frontend Application
 * Real-time voice interaction using Google Gemini Live API with WebSocket
 */

class SomaticVoiceAgent {
    constructor() {
        // Connection state
        this.isConnected = false;
        this.websocket = null;
        this.mediaStream = null;
        this.scriptProcessor = null;
        this.audioWorkletNode = null; // NEW: AudioWorklet replaces ScriptProcessorNode
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 3;
        this.isToggling = false; // Prevent double-click race conditions

        // Audio playback
        this.audioContext = null;
        this.playbackContext = null;
        this.analyser = null;
        this.playbackAnalyser = null;
        this.audioQueue = [];           // Queue of audio buffers to play
        this.isPlaying = false;         // Whether we're currently playing audio
        this.currentAudioSource = null;
        this.nextPlayTime = null;
        this.playbackRate = null;       // NEW: For jitter buffer control
        this.jitterBufferSize = 0;      // NEW: Track buffer latency
        this.targetBufferSize = 0.1;    // NEW: Target 100ms buffer
        this.maxBufferSize = 0.5;       // NEW: Max 500ms before catchup

        // VAD State
        this.vadWorker = null;
        this.isUserSpeaking = false;
        this.speechProb = 0;
        this.vadThreshold = 0.5; // Tuned for Silero


        // Configuration - Optimized for calm, grounded response
        this.config = {
            voice: 'Aoede',       // Female, soothing voice
            speed: 1.0,           // Normal speaking speed
            style: 'grounding',
            temperature: 0.3,     // Lower = faster, more consistent
            language: 'en'        // Language: 'en' for English, 'hi' for Hindi
        };

        this.systemPrompt = '';
        this.systemPrompts = {};  // Store all prompts locally
        this.apiKey = null;

        // Timing for latency measurement
        this.speechStartTime = null;
        this.firstResponseTime = null;
        this.userSpeechEndTime = null;

        // Session timer
        this.sessionStartTime = null;
        this.sessionTimerInterval = null;

        // Connection quality monitoring
        this.latencyHistory = [];
        this.connectionQuality = 'good';

        // Breathing mode
        this.breathingMode = '478'; // 478, box, coherent

        // Transcript state
        this.currentAgentEntry = null;
        this.currentAgentText = '';

        // Ambient sound state
        this.ambientAudio = null;
        this.ambientSound = 'none';
        this.ambientVolume = 0.3;

        // Zen mode state
        this.isZenMode = false;

        // Dimmer mode
        this.isDimmerMode = false;

        // Color breathing
        this.isColorBreathing = true;

        // Transition chimes
        this.chimeAudio = null;

        // Session state
        this.isPaused = false;
        this.pausedAt = null;
        this.pausedDuration = 0;
        this.isThinking = false;        // NEW: "Processing" state between speech and response

        // Breath entrainment (adaptive pacing)
        this.userBreathRate = null;     // NEW: User's detected breath rate
        this.targetBreathRate = 4.75;   // NEW: Target rate for 4-7-8 breathing
        this.breathEntrainment = false; // NEW: Whether to gradually adapt breathing
        this.breathTaps = [];           // NEW: Store user's breath taps

        // Accessibility
        this.ariaLiveRegion = null;     // NEW: Screen reader announcements
        this.micPermissionChecked = false; // NEW: Pre-check status

        // Accessibility settings
        this.settings = this.loadSettings();
        this.applySettings();

        // Session rating
        this.lastRating = null;

        // FSM State Management for Multi-Turn Conversations
        this.sessionState = 'IDLE'; // States: IDLE, ACTIVATION, RESET_COMPLETE, ESC_LOOP
        this.currentSessionScriptId = null;
        this.stateTransitionHistory = [];

        // Preload audio context on construction
        this.preloadAudioContext();

        // Initialize ambient sounds
        this.initAmbientSounds();

        // Initialize aria-live region for accessibility
        this.initAriaLive();

        // Initialize
        this.init();
    }

    // Initialize ambient sound URLs (royalty-free)
    initAmbientSounds() {
        this.ambientSounds = {
            rain: 'https://cdn.freesound.org/previews/531/531947_4921277-lq.mp3',
            ocean: 'https://cdn.freesound.org/previews/527/527409_2524977-lq.mp3',
            forest: 'https://cdn.freesound.org/previews/587/587560_5674468-lq.mp3'
        };
    }

    // Initialize accessibility aria-live region
    initAriaLive() {
        this.ariaLiveRegion = document.createElement('div');
        this.ariaLiveRegion.setAttribute('role', 'status');
        this.ariaLiveRegion.setAttribute('aria-live', 'polite');
        this.ariaLiveRegion.setAttribute('aria-atomic', 'true');
        this.ariaLiveRegion.className = 'sr-only';
        this.ariaLiveRegion.style.cssText = 'position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden;';
        document.body.appendChild(this.ariaLiveRegion);
    }

    // Announce to screen readers
    announceToScreenReader(message) {
        if (this.ariaLiveRegion) {
            this.ariaLiveRegion.textContent = message;
        }
    }

    // Preload audio context for faster first response
    preloadAudioContext() {
        try {
            // Create audio contexts early
            this.playbackContext = new (window.AudioContext || window.webkitAudioContext)({
                sampleRate: 24000,
                latencyHint: 'interactive'
            });

            // Suspend until needed to save resources
            if (this.playbackContext.state === 'running') {
                this.playbackContext.suspend();
            }

            console.log('🔊 Audio context preloaded');
        } catch (e) {
            console.warn('Could not preload audio context:', e);
        }
    }

    // ========================================================================
    // SETTINGS MANAGEMENT (Persistence)
    // ========================================================================

    loadSettings() {
        const defaults = {
            theme: 'dark',
            fontSize: 'medium',
            highContrast: false,
            reduceMotion: false,
            notifications: false,
            ambientVolume: 30
        };

        try {
            const saved = localStorage.getItem('soma_settings');
            return saved ? { ...defaults, ...JSON.parse(saved) } : defaults;
        } catch (e) {
            console.warn('Could not load settings:', e);
            return defaults;
        }
    }

    saveSettings() {
        try {
            localStorage.setItem('soma_settings', JSON.stringify(this.settings));
        } catch (e) {
            console.warn('Could not save settings:', e);
        }
    }

    applySettings() {
        // Apply theme
        document.body.classList.toggle('light-theme', this.settings.theme === 'light');

        // Apply font size
        document.body.classList.remove('font-small', 'font-medium', 'font-large');
        document.body.classList.add(`font-${this.settings.fontSize}`);

        // Apply high contrast
        document.body.classList.toggle('high-contrast', this.settings.highContrast);

        // Apply reduced motion
        document.body.classList.toggle('reduce-motion', this.settings.reduceMotion);

        // Apply ambient volume
        if (this.ambientAudio) {
            this.ambientAudio.volume = this.settings.ambientVolume / 100;
        }

        // Request notification permission if enabled
        if (this.settings.notifications && 'Notification' in window) {
            if (Notification.permission === 'default') {
                Notification.requestPermission();
            }
        }
    }

    async init() {
        console.log('🌿 Initializing Somatic Voice Agent...');

        // Cache DOM elements first
        this.cacheElements();

        // Check microphone permission status early
        await this.checkMicPermissionStatus();

        // Show system check modal on first load
        if (!this.micPermissionChecked) {
            await this.runSystemCheck();
        }

        // Load configuration from server
        await this.loadConfig();

        // Setup all event listeners
        this.setupEventListeners();

        // Initialize audio visualizer
        this.setupVisualizer();

        // Update config display
        this.updateConfigDisplay();

        // Initialize sidebar state for mobile
        this.initSidebarState();

        // Initialize cycling empty state placeholder
        this.initCyclingPlaceholder();

        // Initialize PWA
        this.initPWA();

        // Initialize Audio Pipeline (VAD + Worklet)
        this.initAudioPipeline();

        // Initialize visual sync canvas
        this.initVisualSync();

        // Load somatic scripts
        this.loadSomaticScripts();

        // Show non-chatbot tooltip reminder
        this.showNonChatbotReminder();

        // Show keyboard shortcut hint after delay (desktop only)
        setTimeout(() => this.showKeyboardHint(), 5000);

        console.log('✅ Initialization complete');
    }

    // ========================================================================
    // SYSTEM CHECK (Microphone Permission Pre-Check)
    // ========================================================================

    async checkMicPermissionStatus() {
        // Check if browser supports permissions API
        if (!navigator.permissions || !navigator.permissions.query) {
            console.log('Permissions API not supported');
            return;
        }

        try {
            const result = await navigator.permissions.query({ name: 'microphone' });

            if (result.state === 'granted') {
                this.micPermissionChecked = true;
                console.log('🎤 Microphone permission already granted');
            } else if (result.state === 'prompt') {
                // Will need to prompt user
                this.buttonText.textContent = 'Enable Mic';
                console.log('🎤 Microphone permission will be requested');
            } else if (result.state === 'denied') {
                // Permission denied
                this.buttonText.textContent = 'Mic Blocked';
                this.setStatus('error', 'Mic Blocked');
                console.log('🎤 Microphone permission denied');
            }

            // Listen for permission changes
            result.addEventListener('change', () => {
                if (result.state === 'granted') {
                    this.micPermissionChecked = true;
                    if (!this.isConnected) {
                        this.buttonText.textContent = 'Start Session';
                        this.setStatus('ready', 'Ready to connect');
                    }
                }
            });
        } catch (error) {
            console.log('Could not query microphone permission:', error);
        }
    }

    async runSystemCheck() {
        const modal = document.getElementById('systemCheckModal');
        const continueBtn = document.getElementById('systemCheckContinue');
        const errorDiv = document.getElementById('systemCheckError');

        if (!modal) return; // Modal not in DOM

        modal.style.display = 'flex';

        let allChecksPassed = true;

        // Check 1: Microphone Access
        const micCheck = document.getElementById('micCheck');
        const micMessage = document.getElementById('micMessage');

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            stream.getTracks().forEach(track => track.stop());

            micCheck.classList.add('success');
            micCheck.querySelector('.spinner').style.display = 'none';
            micMessage.textContent = 'Permission granted';
            this.announceToScreenReader('Microphone access granted');
        } catch (error) {
            micCheck.classList.add('error');
            micCheck.querySelector('.spinner').style.display = 'none';
            micMessage.textContent = 'Permission denied - click to allow';
            allChecksPassed = false;
            this.announceToScreenReader('Microphone access denied');
        }

        // Check 2: Audio Output
        const audioCheck = document.getElementById('audioCheck');
        const audioMessage = document.getElementById('audioMessage');

        setTimeout(() => {
            if (typeof AudioContext !== 'undefined' || typeof webkitAudioContext !== 'undefined') {
                audioCheck.classList.add('success');
                audioCheck.querySelector('.spinner').style.display = 'none';
                audioMessage.textContent = 'Ready';
            } else {
                audioCheck.classList.add('error');
                audioCheck.querySelector('.spinner').style.display = 'none';
                audioMessage.textContent = 'Not supported';
                allChecksPassed = false;
            }
        }, 500);

        // Check 3: Network Connection
        const connectionCheck = document.getElementById('connectionCheck');
        const connectionMessage = document.getElementById('connectionMessage');

        setTimeout(() => {
            if (navigator.onLine) {
                connectionCheck.classList.add('success');
                connectionCheck.querySelector('.spinner').style.display = 'none';
                connectionMessage.textContent = 'Connected';
            } else {
                connectionCheck.classList.add('error');
                connectionCheck.querySelector('.spinner').style.display = 'none';
                connectionMessage.textContent = 'Offline';
                allChecksPassed = false;
            }

            // Enable continue button if all checks passed
            setTimeout(() => {
                if (allChecksPassed) {
                    continueBtn.disabled = false;
                    this.micPermissionChecked = true;
                    this.announceToScreenReader('System check passed - ready to continue');
                } else {
                    errorDiv.style.display = 'block';
                    this.announceToScreenReader('System check failed - please check permissions');
                }
            }, 500);
        }, 1000);

        // Continue button handler
        continueBtn.addEventListener('click', () => {
            modal.style.display = 'none';
            this.showToast('✅ System check complete!');
        });
    }

    initSidebarState() {
        const sidebar = document.getElementById('controlPanel');
        if (!sidebar) return;

        // On mobile, sidebar starts hidden (CSS handles initial transform)
        // No classes needed initially - CSS media query applies translateX(100%)

        // Handle window resize - clean up classes when switching between mobile/desktop
        window.addEventListener('resize', () => {
            const isMobile = window.innerWidth <= 1024;
            if (!isMobile) {
                // Reset mobile class when going to desktop
                sidebar.classList.remove('open');
            } else {
                // Reset desktop class when going to mobile
                sidebar.classList.remove('collapsed');
            }
        });
    }

    // Initialize voice preview functionality
    initVoicePreview() {
        // Voice sample messages for each voice
        const voiceSamples = {
            'Puck': 'Hello, I am Puck. I am here to help you ground yourself.',
            'Charon': 'Hello, I am Charon. I am here to help you ground yourself.',
            'Kore': 'Hello, I am Kore. I am here to help you ground yourself.',
            'Fenrir': 'Hello, I am Fenrir. I am here to help you ground yourself.',
            'Aoede': 'Hello, I am Aoede. I am here to help you ground yourself.'
        };

        let currentPreviewAudio = null;

        // Add click handlers to all preview buttons
        document.querySelectorAll('.voice-preview-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();

                const voice = btn.dataset.voice;

                // Stop any currently playing preview
                if (currentPreviewAudio) {
                    currentPreviewAudio.pause();
                    currentPreviewAudio.currentTime = 0;
                    document.querySelectorAll('.voice-preview-btn').forEach(b => b.classList.remove('playing'));
                }

                // If clicking the same button that's playing, just stop
                if (btn.classList.contains('playing')) {
                    btn.classList.remove('playing');
                    return;
                }

                // Show playing state
                btn.classList.add('playing');

                try {
                    // Use Web Speech API for preview (fallback method since we can't use Gemini for preview)
                    if ('speechSynthesis' in window) {
                        const utterance = new SpeechSynthesisUtterance(voiceSamples[voice]);

                        // Try to match voice characteristics
                        const voices = speechSynthesis.getVoices();
                        if (voices.length > 0) {
                            // Select appropriate voice based on name
                            let selectedVoice = null;
                            switch (voice) {
                                case 'Charon':
                                    selectedVoice = voices.find(v => v.name.includes('Deep') || v.name.includes('Male'));
                                    utterance.pitch = 0.7;
                                    break;
                                case 'Kore':
                                    selectedVoice = voices.find(v => v.name.includes('Female'));
                                    utterance.pitch = 1.1;
                                    break;
                                case 'Fenrir':
                                    selectedVoice = voices.find(v => v.name.includes('Male'));
                                    utterance.pitch = 0.8;
                                    break;
                                case 'Aoede':
                                    selectedVoice = voices.find(v => v.name.includes('Female'));
                                    utterance.pitch = 1.2;
                                    break;
                                default:
                                    selectedVoice = voices[0];
                            }

                            if (selectedVoice) {
                                utterance.voice = selectedVoice;
                            }
                        }

                        utterance.rate = 0.85;
                        utterance.volume = 0.8;

                        utterance.onend = () => {
                            btn.classList.remove('playing');
                        };

                        utterance.onerror = () => {
                            btn.classList.remove('playing');
                        };

                        speechSynthesis.speak(utterance);
                        currentPreviewAudio = {
                            pause: () => speechSynthesis.cancel(),
                            currentTime: 0
                        };
                    } else {
                        this.showToast('Voice preview not supported on this device');
                        btn.classList.remove('playing');
                    }
                } catch (error) {
                    console.error('Voice preview error:', error);
                    this.showToast('Could not play voice preview');
                    btn.classList.remove('playing');
                }
            });
        });
    }

    // Initialize cycling placeholder for empty transcript
    initCyclingPlaceholder() {
        const placeholders = [
            'Silence is okay...',
            'Listening...',
            'Just breathe...',
            'Your words are welcome...',
            'Take your time...',
            'No rush...'
        ];

        let currentIndex = 0;
        const placeholderEl = document.getElementById('emptyPlaceholder');

        if (placeholderEl) {
            setInterval(() => {
                currentIndex = (currentIndex + 1) % placeholders.length;
                placeholderEl.style.opacity = '0';

                setTimeout(() => {
                    placeholderEl.textContent = placeholders[currentIndex];
                    placeholderEl.style.opacity = '1';
                }, 300);
            }, 4000);
        }
    }

    cacheElements() {
        // Main elements
        this.talkButton = document.getElementById('talkButton');
        this.buttonText = document.getElementById('buttonText') || { textContent: '' };
        this.statusIndicator = document.getElementById('statusIndicator');
        this.latencyDisplay = document.getElementById('latency');
        this.transcript = document.getElementById('transcript');
        this.visualizer = document.getElementById('visualizer');
        this.breathingGuide = document.getElementById('breathingGuide');

        // Control elements
        this.voiceSelect = document.getElementById('voiceSelect');
        this.speedSlider = document.getElementById('speedSlider');
        this.speedValue = document.getElementById('speedValue');
        this.speedFill = document.getElementById('speedFill');
        this.tempSlider = document.getElementById('tempSlider');
        this.tempValue = document.getElementById('tempValue');
        this.styleButtons = document.querySelectorAll('.style-chip, .style-btn');
        this.currentConfigPre = document.getElementById('currentConfig');
        this.breathText = document.getElementById('breathText');
        this.phaseTimer = document.getElementById('phaseTimer');

        // Voice options (new UI)
        this.voiceOptions = document.querySelectorAll('.voice-option');

        // Modal
        this.errorModal = document.getElementById('errorModal');
        this.errorMessage = document.getElementById('errorMessage');

        // Toast
        this.toast = document.getElementById('toast');
    }

    async loadConfig() {
        try {
            const response = await fetch('/api/config');
            const data = await response.json();

            if (!data.hasApiKey) {
                this.showError('Please add your Gemini API key to the .env file');
                return;
            }

            this.apiKey = data.apiKey;
            this.config = { ...this.config, ...data.config };
            this.systemPrompt = data.systemPrompt;
            this.systemPrompts = data.systemPrompts || {};  // Cache all prompts

            // Update UI with loaded config
            this.syncUIWithConfig();

            // Enable talk button
            this.talkButton.disabled = false;
            this.setStatus('ready', 'Ready to connect');

            console.log('📋 Config loaded:', this.config);

        } catch (error) {
            console.error('Failed to load config:', error);
            this.showError('Failed to connect to server. Is it running?');
        }
    }

    syncUIWithConfig() {
        if (this.voiceSelect) {
            this.voiceSelect.value = this.config.voice;
        }
        if (this.speedSlider) {
            this.speedSlider.value = this.config.speed;
        }
        if (this.speedValue) {
            this.speedValue.textContent = `${this.config.speed}x`;
        }
        if (this.tempSlider) {
            this.tempSlider.value = this.config.temperature;
        }
        if (this.tempValue) {
            this.tempValue.textContent = this.config.temperature;
        }

        // Update style buttons
        this.styleButtons.forEach(btn => {
            btn.classList.toggle('active', btn.dataset.style === this.config.style);
        });

        // Update voice option buttons
        document.querySelectorAll('.voice-option').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.voice === this.config.voice);
        });

        // Update language option buttons
        document.querySelectorAll('.language-option').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.language === this.config.language);
        });

        // Update speed slider fill
        this.updateSliderFill();

        this.updateConfigDisplay();
    }

    updateSliderFill() {
        // Update speed slider with fill effect
        if (this.speedSlider) {
            const min = parseFloat(this.speedSlider.min);
            const max = parseFloat(this.speedSlider.max);
            const val = parseFloat(this.speedSlider.value);
            const percentage = ((val - min) / (max - min)) * 100;

            // Add class and set CSS custom property for fill
            this.speedSlider.classList.add('has-fill');
            this.speedSlider.style.setProperty('--fill-percent', `${percentage}%`);

            // Also update old fill element if exists
            if (this.speedFill) {
                this.speedFill.style.width = `${percentage}%`;
            }
        }

        // Update any other range inputs with fill
        document.querySelectorAll('input[type="range"]').forEach(slider => {
            const min = parseFloat(slider.min) || 0;
            const max = parseFloat(slider.max) || 100;
            const val = parseFloat(slider.value);
            const percentage = ((val - min) / (max - min)) * 100;
            slider.classList.add('has-fill');
            slider.style.setProperty('--fill-percent', `${percentage}%`);
        });
    }

    updateConfigDisplay() {
        if (this.currentConfigPre) {
            this.currentConfigPre.textContent = JSON.stringify(this.config, null, 2);
        }
    }

    // Trigger button ripple effect
    triggerButtonRipple() {
        const ripple = this.talkButton?.querySelector('.button-ripple');
        if (ripple) {
            ripple.classList.remove('animate');
            void ripple.offsetWidth;
            ripple.classList.add('animate');
        }
    }

    setupEventListeners() {
        // Keyboard shortcut - Space to toggle session
        document.addEventListener('keydown', (e) => {
            // Only trigger if not typing in an input/textarea
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

            if (e.code === 'Space') {
                e.preventDefault();
                this.triggerButtonRipple();
                this.toggleSession();
            }
        });

        // Main talk button with ripple effect
        this.talkButton.addEventListener('click', () => {
            this.triggerButtonRipple();
            this.toggleSession();
        });

        // Voice selection - stop current audio when changing voice
        if (this.voiceSelect) {
            this.voiceSelect.addEventListener('change', (e) => {
                this.config.voice = e.target.value;
                this.updateConfigDisplay();

                // Sync voice options
                document.querySelectorAll('.voice-option').forEach(option => {
                    option.classList.toggle('active', option.dataset.voice === this.config.voice);
                });

                // Stop any playing audio when voice changes
                if (this.isConnected) {
                    this.stopCurrentAudio();
                    this.showToast('Voice changed. Restart session to apply.', 'info');
                }
            });
        }

        // Speed slider with fill update
        if (this.speedSlider) {
            this.speedSlider.addEventListener('input', (e) => {
                this.config.speed = parseFloat(e.target.value);
                if (this.speedValue) {
                    this.speedValue.textContent = `${this.config.speed.toFixed(2)}x`;
                }
                this.updateSliderFill();
                this.updateConfigDisplay();
            });
        }

        // Temperature slider
        if (this.tempSlider) {
            this.tempSlider.addEventListener('input', (e) => {
                this.config.temperature = parseFloat(e.target.value);
                if (this.tempValue) {
                    this.tempValue.textContent = this.config.temperature.toFixed(1);
                }
                this.updateConfigDisplay();
            });
        }

        // Style buttons (including style chips)
        this.styleButtons = document.querySelectorAll('.style-chip, .style-btn');
        this.styleButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                this.styleButtons.forEach(b => {
                    b.classList.remove('active');
                    b.setAttribute('aria-checked', 'false');
                });
                btn.classList.add('active');
                btn.setAttribute('aria-checked', 'true');
                this.config.style = btn.dataset.style;
                this.updateConfigDisplay();
            });
        });

        // Language option buttons
        document.querySelectorAll('.language-option').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.language-option').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.config.language = btn.dataset.language;

                // Update hidden select
                const langSelect = document.getElementById('languageSelect');
                if (langSelect) langSelect.value = this.config.language;

                this.updateConfigDisplay();

                // Notify user
                const langName = this.config.language === 'hi' ? 'हिंदी (Hindi)' : 'English';
                this.showToast(`🌐 Language set to ${langName}`);

                // Send config update to backend via WebSocket if connected
                if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
                    this.websocket.send(JSON.stringify({
                        type: 'configUpdate',
                        config: { language: this.config.language }
                    }));
                }

                // If connected, show restart hint
                if (this.isConnected) {
                    this.showToast('Restart session to apply language change', 'info');
                }
            });
        });

        // Quick adjustment buttons
        document.getElementById('slower20')?.addEventListener('click', () => {
            this.config.speed = Math.max(0.5, this.config.speed - 0.17);
            if (this.speedSlider) this.speedSlider.value = this.config.speed;
            if (this.speedValue) this.speedValue.textContent = `${this.config.speed.toFixed(2)}x`;
            this.updateSliderFill();
            this.updateConfigDisplay();
            this.applyChangesLive();
            this.showToast('🐢 Speaking slower');
        });

        document.getElementById('moreGrounding')?.addEventListener('click', () => {
            this.setStyle('grounding');
            this.applyChangesLive();
            this.showToast('🌿 Grounding mode activated');
        });

        document.getElementById('deeperVoice')?.addEventListener('click', () => {
            this.config.voice = 'Charon';
            if (this.voiceSelect) this.voiceSelect.value = 'Charon';
            // Update voice options
            document.querySelectorAll('.voice-option').forEach(option => {
                const isActive = option.dataset.voice === 'Charon';
                option.classList.toggle('active', isActive);
            });
            this.updateConfigDisplay();
            this.applyChangesLive();
            this.showToast('🔊 Deeper voice selected');
        });

        document.getElementById('resetAll')?.addEventListener('click', () => {
            this.config = {
                voice: 'Puck',
                speed: 0.85,
                style: 'grounding',
                temperature: 0.7
            };
            this.syncUIWithConfig();
            this.applyChangesLive();
            this.showToast('↺ Settings reset to defaults');
        });

        // Apply changes button
        document.getElementById('applyChanges')?.addEventListener('click', () => {
            this.applyChangesLive();
        });

        // Settings toggle (collapse button for sidebar)
        const toggleBtn = document.getElementById('collapseBtn');
        const sidebar = document.getElementById('controlPanel');

        toggleBtn?.addEventListener('click', () => {
            const isMobile = window.innerWidth <= 1024;

            if (isMobile) {
                // Mobile: toggle .open class for bottom sheet/slide panel
                sidebar.classList.toggle('open');
            } else {
                // Desktop: toggle .collapsed class for sidebar slide
                sidebar.classList.toggle('collapsed');
            }
        });

        // Clear transcript
        document.getElementById('clearTranscript')?.addEventListener('click', () => {
            this.clearTranscript();
        });

        // Expand transcript
        document.getElementById('expandTranscript')?.addEventListener('click', () => {
            const section = document.getElementById('transcriptSection');
            const btn = document.getElementById('expandTranscript');
            if (section) {
                section.classList.toggle('expanded');
                // Update button icon
                if (btn) {
                    const isExpanded = section.classList.contains('expanded');
                    btn.innerHTML = isExpanded
                        ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="4 14 10 14 10 20"></polyline>
                            <polyline points="20 10 14 10 14 4"></polyline>
                            <line x1="14" y1="10" x2="21" y2="3"></line>
                            <line x1="3" y1="21" x2="10" y2="14"></line>
                           </svg>`
                        : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <polyline points="15 3 21 3 21 9"></polyline>
                            <polyline points="9 21 3 21 3 15"></polyline>
                            <line x1="21" y1="3" x2="14" y2="10"></line>
                            <line x1="3" y1="21" x2="10" y2="14"></line>
                           </svg>`;
                    btn.title = isExpanded ? 'Collapse conversation' : 'Expand conversation';
                }
            }
        });

        // Voice option buttons (new UI)
        document.querySelectorAll('.voice-option').forEach(btn => {
            btn.addEventListener('click', (e) => {
                // Don't trigger voice selection if clicking preview button
                if (e.target.closest('.voice-preview-btn')) {
                    return;
                }

                // Update visual state
                document.querySelectorAll('.voice-option').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                // Update config and hidden select
                const voice = btn.dataset.voice;
                this.config.voice = voice;
                if (this.voiceSelect) {
                    this.voiceSelect.value = voice;
                }
                this.updateConfigDisplay();
            });
        });

        // Voice preview buttons
        this.initVoicePreview();

        // Mobile settings button
        document.getElementById('mobileSettingsBtn')?.addEventListener('click', () => {
            const sidebar = document.getElementById('controlPanel');
            sidebar.classList.toggle('open');
        });

        // Quick phrase buttons
        document.querySelectorAll('.quick-phrase-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const phrase = btn.dataset.phrase;
                const isEmergency = btn.classList.contains('emergency-btn');

                if (phrase && this.isConnected) {
                    this.sendTextMessage(phrase);

                    // Special feedback for emergency button
                    if (isEmergency) {
                        btn.classList.add('triggered');
                        setTimeout(() => btn.classList.remove('triggered'), 500);

                        // Show special emergency toast
                        this.showEmergencyToast('🆘 54321 Grounding Started');

                        // Extra haptic feedback
                        if (navigator.vibrate) {
                            navigator.vibrate([100, 50, 100]);
                        }
                    } else {
                        this.showToast(`💬 Sent: "${phrase.substring(0, 30)}..."`);
                        if (navigator.vibrate) {
                            navigator.vibrate(50);
                        }
                    }
                } else if (!this.isConnected) {
                    // Auto-start session for emergency button
                    if (isEmergency) {
                        this.toggleSession();
                        setTimeout(() => {
                            if (this.isConnected) {
                                this.sendTextMessage(phrase);
                                this.showEmergencyToast('🆘 54321 Grounding Started');
                            }
                        }, 1500);
                    } else {
                        this.showToast('Start a session first', 'warning');
                    }
                }
            });
        });

        // Breathing mode selection
        document.querySelectorAll('.breathing-mode').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.breathing-mode').forEach(b => {
                    b.classList.remove('active');
                    b.setAttribute('aria-checked', 'false');
                });
                btn.classList.add('active');
                btn.setAttribute('aria-checked', 'true');
                this.breathingMode = btn.dataset.mode;
                this.showToast(`Breathing: ${btn.querySelector('.mode-name').textContent}`);

                // Update breathing animation if active
                if (this.isConnected) {
                    this.stopBreathingAnimation();
                    this.startBreathingAnimation();
                }
            });
        });

        // Voice commands via keyboard
        document.addEventListener('keydown', (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

            // S key to stop/pause audio (only when connected)
            if ((e.key === 's' || e.key === 'S') && this.isConnected) {
                this.stopCurrentAudio();
                this.showToast('⏹️ Audio stopped');
            }

            // P key to pause/resume session
            if ((e.key === 'p' || e.key === 'P') && this.isConnected) {
                this.togglePauseResume();
            }

            // Escape to end session or exit zen mode
            if (e.key === 'Escape') {
                if (this.isZenMode) {
                    this.toggleZenMode();
                } else if (this.isConnected) {
                    this.disconnect();
                }
            }

            // F key to toggle zen/fullscreen mode
            if (e.key === 'f' || e.key === 'F') {
                this.toggleZenMode();
            }

            // A key to toggle ambient sounds
            if (e.key === 'a' || e.key === 'A') {
                this.toggleAmbientSoundPanel();
            }

            // D key to toggle dimmer mode
            if (e.key === 'd' || e.key === 'D') {
                this.toggleDimmerMode();
            }

            // G key to toggle settings panel (changed from S to avoid conflict)
            if (e.key === 'g' || e.key === 'G') {
                const controlPanel = document.getElementById('controlPanel');
                if (controlPanel) {
                    controlPanel.classList.toggle('collapsed');
                }
            }

            // ? key to show keyboard shortcuts
            if (e.key === '?') {
                this.showKeyboardShortcuts();
            }

            // Z key to toggle zen mode (alternative to F)
            if (e.key === 'z' || e.key === 'Z') {
                this.toggleZenMode();
            }
        });

        // Hamburger menu toggle - directly toggles settings sidebar
        const hamburgerBtn = document.getElementById('hamburgerMenuBtn');
        const menuDropdown = document.getElementById('headerMenuDropdown');
        const controlPanel = document.getElementById('controlPanel');

        if (hamburgerBtn && controlPanel) {
            hamburgerBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                // Directly toggle settings sidebar
                const isMobile = window.innerWidth <= 1024;
                if (isMobile) {
                    controlPanel.classList.toggle('open');
                } else {
                    controlPanel.classList.toggle('collapsed');
                }
                const isOpen = !controlPanel.classList.contains('collapsed') && !controlPanel.classList.contains('open');
                hamburgerBtn.setAttribute('aria-expanded', !isOpen);
            });
        }

        // Accessibility Menu
        const accessibilityBtn = document.getElementById('accessibilityMenuBtn');
        const accessibilityDropdown = document.getElementById('accessibilityDropdown');

        if (accessibilityBtn && accessibilityDropdown) {
            accessibilityBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const isOpen = accessibilityDropdown.classList.contains('show');
                accessibilityDropdown.classList.toggle('show', !isOpen);
                accessibilityBtn.setAttribute('aria-expanded', !isOpen);
            });

            document.getElementById('closeAccessibilityBtn')?.addEventListener('click', () => {
                accessibilityDropdown.classList.remove('show');
                accessibilityBtn.setAttribute('aria-expanded', 'false');
            });

            // Close when clicking outside
            document.addEventListener('click', (e) => {
                if (!accessibilityBtn.contains(e.target) && !accessibilityDropdown.contains(e.target)) {
                    accessibilityDropdown.classList.remove('show');
                    accessibilityBtn.setAttribute('aria-expanded', 'false');
                }
            });

            // Theme toggle
            document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    document.querySelectorAll('.theme-toggle-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    this.settings.theme = btn.dataset.theme;
                    this.saveSettings();
                    this.applySettings();
                    this.showToast(`Theme: ${this.settings.theme}`);
                });
            });

            // Font size controls
            document.querySelectorAll('.font-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    document.querySelectorAll('.font-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    this.settings.fontSize = btn.dataset.size;
                    this.saveSettings();
                    this.applySettings();
                    this.showToast(`Font size: ${this.settings.fontSize}`);
                });
            });

            // High contrast toggle
            document.getElementById('highContrastToggle')?.addEventListener('change', (e) => {
                this.settings.highContrast = e.target.checked;
                this.saveSettings();
                this.applySettings();
                this.showToast(e.target.checked ? 'High contrast enabled' : 'High contrast disabled');
            });

            // Reduce motion toggle
            document.getElementById('reduceMotionToggle')?.addEventListener('change', (e) => {
                this.settings.reduceMotion = e.target.checked;
                this.saveSettings();
                this.applySettings();
                this.showToast(e.target.checked ? 'Motion reduced' : 'Motion restored');
            });

            // Notifications toggle
            document.getElementById('notificationsToggle')?.addEventListener('change', (e) => {
                this.settings.notifications = e.target.checked;
                this.saveSettings();
                this.applySettings();
                this.showToast(e.target.checked ? 'Notifications enabled' : 'Notifications disabled');
            });

            // Sync UI with saved settings
            this.syncAccessibilityUI();
        }

        // Quick Style Switcher (during session)
        document.querySelectorAll('.quick-style-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const style = btn.dataset.style;
                this.switchStyle(style);

                // Update active state
                document.querySelectorAll('.quick-style-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');

                this.showToast(`Style: ${style}`);
            });
        });

        // Note: P key pause/resume is now handled in the main keyboard handler above

        // Persist ambient volume
        document.getElementById('ambientVolume')?.addEventListener('change', (e) => {
            this.settings.ambientVolume = parseInt(e.target.value);
            this.saveSettings();
        });

        // Zen mode button
        document.getElementById('zenModeBtn')?.addEventListener('click', () => {
            this.toggleZenMode();
        });

        // Zen exit button
        document.getElementById('zenExitBtn')?.addEventListener('click', () => {
            this.toggleZenMode();
        });

        // Ambient sound button
        document.getElementById('ambientSoundBtn')?.addEventListener('click', () => {
            this.toggleAmbientSoundPanel();
        });

        // Ambient sound selection
        document.querySelectorAll('.ambient-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const sound = btn.dataset.sound;
                this.setAmbientSound(sound);

                // Update button states
                document.querySelectorAll('.ambient-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
            });
        });

        // Ambient volume slider
        document.getElementById('ambientVolume')?.addEventListener('input', (e) => {
            this.ambientVolume = e.target.value / 100;
            if (this.ambientAudio) {
                this.ambientAudio.volume = this.ambientVolume;
            }
        });

        // Dimmer mode button
        document.getElementById('dimmerModeBtn')?.addEventListener('click', () => {
            this.toggleDimmerMode();
        });

        // Post-session check-in rating
        document.querySelectorAll('.rating-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.rating-btn').forEach(b => b.classList.remove('selected'));
                btn.classList.add('selected');

                const rating = btn.dataset.rating;
                this.saveSessionRating(rating);

                setTimeout(() => {
                    this.hideCheckinModal();
                    this.showToast('🙏 Thank you for your feedback');
                }, 500);
            });
        });

        // Check-in skip button
        document.getElementById('checkinSkip')?.addEventListener('click', () => {
            this.hideCheckinModal();
        });

        // Check-in submit button
        document.getElementById('checkinSubmit')?.addEventListener('click', () => {
            const slider = document.getElementById('checkinSlider');
            if (slider) {
                this.lastRating = parseFloat(slider.value);
                this.saveSessionRating(this.lastRating);
            }
            this.hideCheckinModal();
            this.showToast('🙏 Thank you for your feedback');
        });
    }

    // ============================================================================
    // ZEN MODE - Fullscreen Immersive Experience
    // ============================================================================

    toggleZenMode() {
        this.isZenMode = !this.isZenMode;
        const overlay = document.getElementById('zenModeOverlay');
        const btn = document.getElementById('zenModeBtn');

        if (this.isZenMode) {
            // Smooth transition with 0.5s CSS ease-in-out
            overlay?.classList.add('active');
            btn?.classList.add('active');
            document.body.classList.add('color-breathing');

            // Apply smooth transition styles
            if (overlay) {
                overlay.style.transition = 'opacity 0.5s ease-in-out, transform 0.5s ease-in-out';
            }

            // Try to go fullscreen (deliberate, calm transition)
            if (document.documentElement.requestFullscreen) {
                document.documentElement.requestFullscreen().catch(() => {
                    console.log('Fullscreen not supported or denied');
                });
            }

            // Start zen breathing animation
            this.startZenBreathing();

            // Initialize mobile touch controls with swipe gestures
            this.initMobileTouch();
            this.initZenMobileGestures();

            // Initialize zen controls auto-hide (3s inactivity)
            this.initZenControlsAutoHide();

            // Start visual sync if ambient sound is playing
            if (this.ambientSound !== 'none') {
                this.applyAmbientVisualSync(this.ambientSound);
            }

            console.log('🧘 Zen Mode activated with smooth transitions');
        } else {
            overlay?.classList.remove('active');
            overlay?.classList.remove('show-controls');
            btn?.classList.remove('active');
            document.body.classList.remove('color-breathing');

            // Exit fullscreen
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => { });
            }

            this.stopZenBreathing();
            this.stopVisualSync();
            this.cleanupZenControlsAutoHide();
            this.cleanupZenMobileGestures();

            console.log('🧘 Zen Mode deactivated');
        }
    }

    // Zen Mode mobile gesture support (swipe down or single tap to reveal controls)
    initZenMobileGestures() {
        if (!('ontouchstart' in window)) return;

        const overlay = document.getElementById('zenModeOverlay');
        if (!overlay) return;

        let touchStartY = 0;
        let touchStartTime = 0;

        this.zenTouchStart = (e) => {
            touchStartY = e.touches[0].clientY;
            touchStartTime = Date.now();
        };

        this.zenTouchEnd = (e) => {
            const touchEndY = e.changedTouches[0].clientY;
            const touchEndTime = Date.now();
            const swipeDistance = touchEndY - touchStartY;
            const swipeDuration = touchEndTime - touchStartTime;

            // Detect swipe down gesture (100px minimum, within 300ms)
            if (swipeDistance > 100 && swipeDuration < 300) {
                // Show exit confirmation
                overlay.classList.add('show-controls');
                console.log('📱 Swipe down detected - showing exit controls');
            }

            // Detect single tap (minimal movement, quick duration)
            if (Math.abs(swipeDistance) < 10 && swipeDuration < 200) {
                // Toggle ambient controls visibility
                overlay.classList.toggle('show-controls');
                console.log('📱 Single tap detected - toggling controls');
            }
        };

        overlay.addEventListener('touchstart', this.zenTouchStart, { passive: true });
        overlay.addEventListener('touchend', this.zenTouchEnd, { passive: true });
    }

    cleanupZenMobileGestures() {
        const overlay = document.getElementById('zenModeOverlay');
        if (!overlay || !this.zenTouchStart) return;

        overlay.removeEventListener('touchstart', this.zenTouchStart);
        overlay.removeEventListener('touchend', this.zenTouchEnd);
        this.zenTouchStart = null;
        this.zenTouchEnd = null;
    }

    // Auto-hide zen controls after inactivity (3 seconds)
    initZenControlsAutoHide() {
        const overlay = document.getElementById('zenModeOverlay');
        if (!overlay) return;

        let hideTimeout;

        const showControls = () => {
            overlay.classList.add('show-controls');
            overlay.style.cursor = 'default';

            clearTimeout(hideTimeout);
            hideTimeout = setTimeout(() => {
                overlay.classList.remove('show-controls');
                overlay.style.cursor = 'none';
            }, 3000);
        };

        // Show controls on mouse movement
        const onMouseMove = () => showControls();
        const onTouchStart = () => showControls();

        overlay.addEventListener('mousemove', onMouseMove);
        overlay.addEventListener('touchstart', onTouchStart);

        // Store cleanup function
        this.cleanupZenControlsAutoHide = () => {
            clearTimeout(hideTimeout);
            overlay.removeEventListener('mousemove', onMouseMove);
            overlay.removeEventListener('touchstart', onTouchStart);
            overlay.style.cursor = 'default';
        };

        // Setup zen control button handlers
        document.getElementById('zenAmbientBtn')?.addEventListener('click', () => {
            this.toggleAmbientSoundPanel();
        });

        document.getElementById('zenVolumeSlider')?.addEventListener('input', (e) => {
            this.ambientVolume = e.target.value / 100;
            if (this.ambientAudio) {
                this.ambientAudio.volume = this.ambientVolume;
            }
        });

        document.getElementById('zenDimmerBtn')?.addEventListener('click', () => {
            this.toggleDimmerMode();
        });

        // Initial show
        showControls();
    }

    startZenBreathing() {
        const zenText = document.getElementById('zenText');
        const phases = this.getBreathingPhases();
        let phaseIndex = 0;

        const updateZenPhase = () => {
            if (!this.isZenMode) return;

            const phase = phases[phaseIndex];
            if (zenText) zenText.textContent = phase.label + '...';

            phaseIndex = (phaseIndex + 1) % phases.length;
            this.zenBreathingTimeout = setTimeout(updateZenPhase, phase.duration);
        };

        updateZenPhase();
    }

    stopZenBreathing() {
        if (this.zenBreathingTimeout) {
            clearTimeout(this.zenBreathingTimeout);
            this.zenBreathingTimeout = null;
        }
    }

    getBreathingPhases() {
        const patterns = {
            '478': [
                { label: 'Breathe in', duration: 4000 },
                { label: 'Hold', duration: 7000 },
                { label: 'Breathe out', duration: 8000 }
            ],
            'box': [
                { label: 'Breathe in', duration: 4000 },
                { label: 'Hold', duration: 4000 },
                { label: 'Breathe out', duration: 4000 },
                { label: 'Hold', duration: 4000 }
            ],
            'coherent': [
                { label: 'Breathe in', duration: 5000 },
                { label: 'Breathe out', duration: 5000 }
            ]
        };
        return patterns[this.breathingMode] || patterns['478'];
    }

    // ============================================================================
    // AMBIENT SOUNDS
    // ============================================================================

    toggleAmbientSoundPanel() {
        const panel = document.getElementById('ambientSounds');
        const btn = document.getElementById('ambientSoundBtn');

        if (panel) {
            const isVisible = panel.style.display !== 'none';
            panel.style.display = isVisible ? 'none' : 'flex';
            btn?.classList.toggle('active', !isVisible);
        }
    }

    // Helper functions for mood slider display with emoji feedback
    updateSliderDisplay(slider, valueDisplay, emojiDisplay) {
        const value = parseFloat(slider.value);
        const ratingText = this.getRatingText(value);
        const emoji = this.getRatingEmoji(value);

        if (valueDisplay) {
            valueDisplay.textContent = ratingText;
        }
        if (emojiDisplay) {
            emojiDisplay.textContent = emoji;
        }
    }

    getRatingText(rating) {
        // Non-judgmental language for mood check
        if (rating <= 1.5) return 'More Activated';
        if (rating <= 2.5) return 'Somewhat Settled';
        if (rating <= 3.5) return 'Neutral';
        if (rating <= 4.5) return 'Calmer';
        return 'Much Calmer';
    }

    getRatingEmoji(rating) {
        if (rating <= 1.5) return '😰';
        if (rating <= 2.5) return '😐';
        if (rating <= 3.5) return '😌';
        if (rating <= 4.5) return '😊';
        return '😇';
    }

    setAmbientSound(sound) {
        // Stop current ambient
        if (this.ambientAudio) {
            this.ambientAudio.pause();
            this.ambientAudio = null;
        }

        this.ambientSound = sound;

        // Apply visual sync effects
        this.applyAmbientVisualSync(sound);

        // Update ambient button states
        document.querySelectorAll('.ambient-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.sound === sound);
        });

        if (sound === 'none') {
            this.showToast('🔇 Ambient sound off');
            return;
        }

        const url = this.ambientSounds[sound];
        if (url) {
            this.ambientAudio = new Audio(url);
            this.ambientAudio.loop = true;
            this.ambientAudio.volume = this.ambientVolume;
            this.ambientAudio.play().catch(e => {
                console.warn('Could not play ambient sound:', e);
                this.showToast('⚠️ Could not load ambient sound', 'warning');
            });

            const soundNames = { rain: '🌧️ Rain', ocean: '🌊 Ocean', forest: '🌲 Forest' };
            this.showToast(`${soundNames[sound]} ambient playing`);
        }
    }

    stopAmbientSound() {
        if (this.ambientAudio) {
            this.ambientAudio.pause();
            this.ambientAudio = null;
        }
        this.stopVisualSync();
    }

    // ============================================================================
    // DIMMER MODE
    // ============================================================================

    toggleDimmerMode() {
        this.isDimmerMode = !this.isDimmerMode;
        document.body.classList.toggle('dimmer-mode', this.isDimmerMode);
        document.getElementById('dimmerModeBtn')?.classList.toggle('active', this.isDimmerMode);

        this.showToast(this.isDimmerMode ? '🌙 Dimmer mode on' : '☀️ Dimmer mode off');
    }

    // ============================================================================
    // POST-SESSION CHECK-IN - Enhanced with Slider
    // ============================================================================

    showCheckinModal() {
        const modal = document.getElementById('checkinModal');
        modal?.classList.add('active');

        // Set up slider interaction
        const slider = document.getElementById('checkinSlider');
        const sliderEmoji = document.getElementById('sliderEmoji');
        const ticks = document.querySelectorAll('.slider-ticks span');

        const emojis = ['😰', '😟', '😐', '😌', '😊'];

        const updateSliderDisplay = (value) => {
            const roundedValue = Math.round(value);
            const index = Math.max(0, Math.min(4, roundedValue - 1));
            if (sliderEmoji) sliderEmoji.textContent = emojis[index];

            // Update tick highlights
            ticks.forEach((tick, i) => {
                tick.classList.toggle('active', i + 1 === roundedValue);
            });
        };

        if (slider) {
            slider.value = 3; // Reset to neutral
            updateSliderDisplay(3);

            slider.addEventListener('input', (e) => {
                updateSliderDisplay(parseFloat(e.target.value));
            });
        }

        // Allow clicking on emoji ticks
        ticks.forEach(tick => {
            tick.addEventListener('click', () => {
                const value = parseInt(tick.dataset.value);
                if (slider) slider.value = value;
                updateSliderDisplay(value);
            });
        });

        // Update session summary
        const duration = this.sessionStartTime ? Math.floor((Date.now() - this.sessionStartTime) / 1000) : 0;
        const minutes = Math.floor(duration / 60);
        const seconds = duration % 60;

        const summaryDuration = document.getElementById('summaryDuration');
        const summaryStyle = document.getElementById('summaryStyle');
        const summaryBreathing = document.getElementById('summaryBreathing');
        const summaryScript = document.getElementById('summaryScript');

        if (summaryDuration) {
            summaryDuration.textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;
        }
        if (summaryStyle) {
            const styleNames = { grounding: 'Grounding', directive: 'Directive', gentle: 'Gentle' };
            summaryStyle.textContent = styleNames[this.config.style] || 'Grounding';
        }
        if (summaryBreathing) {
            summaryBreathing.textContent = this.breathingPattern || '4-7-8';
        }
        if (summaryScript) {
            summaryScript.textContent = this.currentSessionScriptId || 'None';
        }

        // Set up submit handler
        const submitBtn = document.getElementById('checkinSubmit');
        submitBtn?.addEventListener('click', () => {
            const rating = slider ? parseFloat(slider.value) : 3;
            this.saveSessionRating(rating);
            this.hideCheckinModal();
            this.showToast('🙏 Session saved');
        }, { once: true });
    }

    hideCheckinModal() {
        const modal = document.getElementById('checkinModal');
        modal?.classList.remove('active');
    }

    saveSessionRating(rating) {
        // Store comprehensive session data locally including FSM state
        const sessions = JSON.parse(localStorage.getItem('soma_sessions') || '[]');

        const sessionData = {
            date: new Date().toISOString(),
            duration: this.sessionStartTime ? Math.floor((Date.now() - this.sessionStartTime - this.pausedDuration) / 1000) : 0,
            rating: parseFloat(rating),
            breathingMode: this.breathingMode,
            style: this.config.style,
            voice: this.config.voice,
            speed: this.config.speed,
            // FSM State tracking for post-session analysis
            fsmData: {
                finalState: this.sessionState,
                scriptUsed: this.currentSessionScriptId,
                transitionCount: this.stateTransitionHistory.length,
                stateSequence: this.stateTransitionHistory.map(t => `${t.from}→${t.to}`).join(', '),
                escalated: this.stateTransitionHistory.some(t => t.to === 'ESC_LOOP')
            },
            // Session quality metrics
            metrics: {
                pauseCount: this.pausedDuration > 0 ? 1 : 0,
                ambientSound: this.ambientSound,
                messageCount: document.querySelectorAll('.transcript-entry').length
            }
        };

        sessions.push(sessionData);
        localStorage.setItem('soma_sessions', JSON.stringify(sessions.slice(-50))); // Keep last 50
        console.log('📊 Session saved with FSM data:', sessionData.fsmData);
    }

    // ============================================================================
    // TRANSITION CHIMES
    // ============================================================================

    playTransitionChime() {
        // Create a gentle chime using Web Audio API
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const oscillator = ctx.createOscillator();
            const gainNode = ctx.createGain();

            oscillator.connect(gainNode);
            gainNode.connect(ctx.destination);

            oscillator.frequency.value = 528; // Solfeggio frequency
            oscillator.type = 'sine';

            gainNode.gain.setValueAtTime(0, ctx.currentTime);
            gainNode.gain.linearRampToValueAtTime(0.1, ctx.currentTime + 0.1);
            gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.5);

            oscillator.start(ctx.currentTime);
            oscillator.stop(ctx.currentTime + 1.5);

            // Show indicator (optional visual feedback)
            const indicator = document.getElementById('chimeIndicator');
            if (indicator) {
                indicator.style.display = 'block';
                indicator.classList.add('visible');
                setTimeout(() => {
                    indicator.classList.remove('visible');
                    setTimeout(() => indicator.style.display = 'none', 300);
                }, 1500);
            }
        } catch (e) {
            console.warn('Could not play chime:', e);
        }
    }

    // Play a gentle start chime when session begins
    playStartChime() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();

            // First tone (lower)
            const osc1 = ctx.createOscillator();
            const gain1 = ctx.createGain();
            osc1.connect(gain1);
            gain1.connect(ctx.destination);
            osc1.frequency.value = 440; // A4
            osc1.type = 'sine';
            gain1.gain.setValueAtTime(0, ctx.currentTime);
            gain1.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 0.05);
            gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
            osc1.start(ctx.currentTime);
            osc1.stop(ctx.currentTime + 0.3);

            // Second tone (higher) - gentle ascending feel
            const osc2 = ctx.createOscillator();
            const gain2 = ctx.createGain();
            osc2.connect(gain2);
            gain2.connect(ctx.destination);
            osc2.frequency.value = 554; // C#5 - uplifting interval
            osc2.type = 'sine';
            gain2.gain.setValueAtTime(0, ctx.currentTime + 0.15);
            gain2.gain.linearRampToValueAtTime(0.12, ctx.currentTime + 0.2);
            gain2.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
            osc2.start(ctx.currentTime + 0.15);
            osc2.stop(ctx.currentTime + 0.5);

            console.log('🔔 Start chime played');
        } catch (e) {
            console.warn('Could not play start chime:', e);
        }
    }

    // Send text message to Gemini
    sendTextMessage(text) {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) return;

        const message = {
            clientContent: {
                turns: [{
                    role: "user",
                    parts: [{ text: text }]
                }],
                turnComplete: true
            }
        };

        this.websocket.send(JSON.stringify(message));
        this.updateUserTranscript(text);
        console.log('📤 Sent text message:', text);
    }

    // ========================================================================
    // FSM STATE MANAGEMENT - Multi-Turn Somatic Conversations
    // ========================================================================

    transitionState(newState, reason = '') {
        const oldState = this.sessionState;
        this.sessionState = newState;

        // Track transition history for debugging
        this.stateTransitionHistory.push({
            from: oldState,
            to: newState,
            reason: reason,
            timestamp: Date.now()
        });

        console.log(`🔄 FSM Transition: ${oldState} → ${newState}`);
        if (reason) console.log(`   Reason: ${reason}`);

        // Execute state-specific actions based on backend states
        // Backend uses: BREATHING, LISTENING, CLOSING
        switch (newState) {
            case 'BREATHING':
                this.updateBreathText('Breathe...');
                break;
            case 'LISTENING':
                this.updateBreathText('Listening...');
                break;
            case 'CLOSING':
                this.showToast('🙏 Session winding down');
                this.updateBreathText('Closing...');
                break;
        }

        // Update UI to reflect current state
        this.updateStateUI();
    }

    sendReflectionPrompt() {
        // This is now handled by the backend via tool calling
        console.log('💭 Reflection prompt - backend handles via update_session_state tool');
    }

    sendEscalatedPrompt() {
        // This is now handled by the backend via tool calling
        console.log('🚨 Escalated prompt - backend handles via update_session_state tool');
    }

    sendGentleReflectionPrompt() {
        // This is now handled by the backend via tool calling
        console.log('🌿 Gentle prompt - backend handles via update_session_state tool');
    }

    updateStateUI() {
        // Update UI elements based on current FSM state
        // Using backend states: IDLE, BREATHING, LISTENING, CLOSING
        const stateIndicator = document.getElementById('sessionState');

        switch (this.sessionState) {
            case 'IDLE':
                if (stateIndicator) stateIndicator.textContent = 'Ready';
                this.updateBreathText('Tap to begin');
                break;

            case 'BREATHING':
                if (stateIndicator) stateIndicator.textContent = 'Breathing';
                this.updateBreathText('Breathe...');
                break;

            case 'LISTENING':
                if (stateIndicator) stateIndicator.textContent = 'Listening';
                this.updateBreathText('Speak when ready...');
                break;

            case 'CLOSING':
                if (stateIndicator) stateIndicator.textContent = 'Closing';
                this.updateBreathText('Take care...');
                break;

            default:
                // Fallback for any unrecognized states
                if (stateIndicator) stateIndicator.textContent = this.sessionState;
                break;
        }

        console.log('🎨 UI updated for state:', this.sessionState);
    }

    // Note: startSessionTimer is defined later with notification support (line ~3365)

    stopSessionTimer() {
        if (this.sessionTimerInterval) {
            clearInterval(this.sessionTimerInterval);
            this.sessionTimerInterval = null;
        }

        const timerEl = document.getElementById('sessionTimer');
        if (timerEl) {
            timerEl.style.display = 'none';
            timerEl.classList.remove('active');
        }

        const timeEl = document.getElementById('sessionTime');
        if (timeEl) timeEl.textContent = '00:00';

        this.sessionStartTime = null;
    }

    // Format time helper function
    formatTime(milliseconds) {
        const seconds = Math.floor(milliseconds / 1000);
        const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
        const secs = (seconds % 60).toString().padStart(2, '0');
        return `${mins}:${secs}`;
    }

    // Connection quality monitoring
    updateConnectionQuality(latency) {
        this.latencyHistory.push(latency);
        if (this.latencyHistory.length > 10) this.latencyHistory.shift();

        const avgLatency = this.latencyHistory.reduce((a, b) => a + b, 0) / this.latencyHistory.length;

        let quality = 'excellent';
        if (avgLatency > 2000) quality = 'poor';
        else if (avgLatency > 1500) quality = 'fair';
        else if (avgLatency > 800) quality = 'good';

        this.connectionQuality = quality;

        const qualityEl = document.getElementById('connectionQuality');
        if (qualityEl) {
            qualityEl.style.display = 'flex';
            qualityEl.className = `connection-quality ${quality}`;
        }
    }

    // Auto-reconnect on connection drop
    async attemptReconnect() {
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            this.showError('Connection lost. Please restart the session.');
            this.reconnectAttempts = 0;
            return;
        }

        this.reconnectAttempts++;
        this.showToast(`🔄 Reconnecting... (${this.reconnectAttempts}/${this.maxReconnectAttempts})`, 'warning');

        await new Promise(resolve => setTimeout(resolve, 1000 * this.reconnectAttempts));

        try {
            await this.connect();
            this.reconnectAttempts = 0;
            this.showToast('✅ Reconnected!');
        } catch (e) {
            console.error('Reconnect failed:', e);
            this.attemptReconnect();
        }
    }

    setStyle(style) {
        this.config.style = style;
        // Update both style buttons and style chips
        document.querySelectorAll('.style-chip, .style-btn').forEach(btn => {
            const isActive = btn.dataset.style === style;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-checked', isActive);
        });
        this.updateConfigDisplay();
    }

    // Breathing Animation - supports multiple modes
    startBreathingAnimation() {
        if (this.breathingGuide) {
            this.breathingGuide.classList.add('breathing-active');
        }

        // Define breathing patterns
        const breathingPatterns = {
            '478': [
                { label: 'Inhale', duration: 4000 },
                { label: 'Hold', duration: 7000 },
                { label: 'Exhale', duration: 8000 }
            ],
            'box': [
                { label: 'Inhale', duration: 4000 },
                { label: 'Hold', duration: 4000 },
                { label: 'Exhale', duration: 4000 },
                { label: 'Hold', duration: 4000 }
            ],
            'coherent': [
                { label: 'Inhale', duration: 5000 },
                { label: 'Exhale', duration: 5000 }
            ]
        };

        const phases = breathingPatterns[this.breathingMode] || breathingPatterns['478'];
        let phaseIndex = 0;

        const updatePhase = () => {
            if (!this.isConnected) return;

            const phase = phases[phaseIndex];
            const phaseLabel = this.breathText?.querySelector('.phase-label');
            if (phaseLabel) {
                phaseLabel.textContent = phase.label;
            }

            // Update breath text
            this.updateBreathText(phase.label + '...');

            phaseIndex = (phaseIndex + 1) % phases.length;
            this.breathingTimeout = setTimeout(updatePhase, phase.duration);
        };

        updatePhase();
    }

    stopBreathingAnimation() {
        if (this.breathingTimeout) {
            clearTimeout(this.breathingTimeout);
            this.breathingTimeout = null;
        }
        if (this.breathingGuide) {
            this.breathingGuide.classList.remove('breathing-active');
        }
        const phaseLabel = this.breathText?.querySelector('.phase-label');
        if (phaseLabel) {
            phaseLabel.textContent = 'Press to begin';
        }
    }

    async applyChangesLive() {
        try {
            // Stop current audio to prevent glitches during settings change
            this.stopCurrentAudio();

            // Update server config
            const response = await fetch('/api/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(this.config)
            });

            const data = await response.json();

            if (data.success) {
                this.systemPrompt = data.systemPrompt;

                // If connected, notify user to restart for changes
                if (this.isConnected) {
                    this.updateSession();
                }

                this.showToast('✅ Settings applied!');
            }

        } catch (error) {
            console.error('Failed to apply changes:', error);
            this.showToast('❌ Failed to apply changes', 'error');
        }
    }

    async toggleSession() {
        if (this.isToggling) return;
        this.isToggling = true;

        // Immediate UI feedback for responsiveness
        if (this.isConnected) {
            // Stopping - immediate visual feedback
            this.setStatus('ready', 'Stopping...');
            if (this.buttonText) this.buttonText.textContent = 'Stopping...';
        } else {
            // Starting - show connecting state immediately
            this.setStatus('connecting', 'Connecting...');
            if (this.buttonText) this.buttonText.textContent = 'Connecting...';
        }

        try {
            if (this.isConnected) {
                // Stopping - no need to init playback context
                this.disconnect();
            } else {
                // Starting - need audio context ready
                // CRITICAL: Resume audio context inside user gesture (click/touch)
                // This satisfies Safari/Chrome Autoplay policies
                await this.initPlaybackContext();
                await this.connect();
            }
        } finally {
            this.isToggling = false;
        }
        if (this.sessionState === 'IDLE' && !this.isConnected) {
            if (this.buttonText) this.buttonText.textContent = 'Start Session';
            this.talkButton.classList.remove('active');
            // Ensure pulsating animation is visible in idle state
            this.talkButton.style.animation = '';
        }
    }

    async connect() {
        this.setStatus('connecting', 'Connecting...');
        if (this.buttonText) this.buttonText.textContent = 'Connecting...';
        this.talkButton.disabled = true;

        // Reset intentional disconnect flag for new session
        this.intentionalDisconnect = false;

        try {
            // Step 1: Get microphone access first
            console.log('🎤 Requesting microphone access...');
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    sampleRate: 16000,
                    channelCount: 1,
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });

            // Connect input to visualizer
            this.connectInputToVisualizer(this.mediaStream);

            // Step 2: Set up audio context for recording with AudioWorklet
            console.log('🔊 Setting up audio processing...');
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
            const source = this.audioContext.createMediaStreamSource(this.mediaStream);

            // Load AudioWorklet module (modern replacement for ScriptProcessorNode)
            try {
                await this.audioContext.audioWorklet.addModule('/audio-processor.js');
                this.audioWorkletNode = new AudioWorkletNode(this.audioContext, 'audio-processor');

                // Listen for messages from AudioWorklet
                this.audioWorkletNode.port.onmessage = (event) => {
                    this.handleAudioWorkletMessage(event.data);
                };

                console.log('✅ AudioWorklet initialized');
            } catch (error) {
                console.warn('⚠️ AudioWorklet not supported, falling back to ScriptProcessorNode:', error);
                this.scriptProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);
            }

            // Step 3: Connect to Gemini Live API via backend proxy
            console.log('🌐 Connecting to Gemini Live API via proxy...');

            // Connect to local proxy instead of directly to Gemini
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsUrl = `${protocol}//${window.location.host}/api/gemini-proxy`;
            console.log('🔗 WebSocket URL:', wsUrl);

            this.websocket = new WebSocket(wsUrl);

            this.websocket.onopen = () => {
                console.log('✅ WebSocket connected');
                this.sendSetupMessage();
                this.startSafetyMonitor();

                // Start sending audio (AudioWorklet or ScriptProcessor fallback)
                if (this.audioWorkletNode) {
                    source.connect(this.audioWorkletNode);
                    this.audioWorkletNode.connect(this.audioContext.destination);
                    console.log('🎙️ Using AudioWorklet for audio processing');
                } else if (this.scriptProcessor) {
                    source.connect(this.scriptProcessor);
                    this.scriptProcessor.connect(this.audioContext.destination);
                    console.log('🎙️ Using ScriptProcessor (fallback)');

                    // Track when user is speaking for latency measurement
                    let silenceFrames = 0;
                    const SILENCE_THRESHOLD = 0.01;
                    const SILENCE_FRAMES_NEEDED = 10; // ~160ms of silence

                    this.scriptProcessor.onaudioprocess = (e) => {
                        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) return;

                        // Do not send mic audio while agent is speaking to avoid echo
                        const isAgentSpeaking =
                            !!this.currentAudioSource ||
                            this.breathingGuide?.classList.contains('speaking') ||
                            (Date.now() - (this.lastSpeechEndTime || 0) < 500);
                        if (isAgentSpeaking) {
                            return;
                        }

                        const inputData = e.inputBuffer.getChannelData(0);

                        // Compute max level for simple VAD
                        let maxLevel = 0;
                        for (let i = 0; i < inputData.length; i++) {
                            maxLevel = Math.max(maxLevel, Math.abs(inputData[i]));
                        }

                        const SILENCE_THRESHOLD = 0.01;
                        const SILENCE_FRAMES_NEEDED = 10; // ~160ms of silence

                        if (maxLevel > SILENCE_THRESHOLD) {
                            // User is speaking
                            silenceFrames = 0;
                            this.userSpeechEndTime = Date.now();

                            if (!this.isUserSpeaking && !this.isThinking) {
                                this.isUserSpeaking = true;
                                this.breathingGuide?.classList.add('listening');
                                if (this.buttonText) this.buttonText.textContent = 'Listening...';
                            }
                        } else {
                            // Silence
                            silenceFrames++;

                            if (silenceFrames >= SILENCE_FRAMES_NEEDED && this.isUserSpeaking) {
                                // End of current user turn
                                this.isUserSpeaking = false;
                                this.breathingGuide?.classList.remove('listening');
                                this.isThinking = true;
                                if (this.buttonText) this.buttonText.textContent = 'Responding...';

                                // Tell backend this turn is done and interrupt any ongoing audio
                                if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
                                    this.websocket.send(JSON.stringify({ type: 'interrupt' }));
                                }
                            }
                        }

                        // Only send audio while user is actively speaking and not in "thinking" phase
                        if (!this.isUserSpeaking || this.isThinking) return;

                        const pcm16 = this.floatTo16BitPCM(inputData);
                        const base64Audio = this.arrayBufferToBase64(pcm16.buffer);
                        this.websocket.send(
                            JSON.stringify({
                                realtimeInput: {
                                    mediaChunks: [
                                        {
                                            mimeType: 'audio/pcm;rate=16000',
                                            data: base64Audio,
                                        },
                                    ],
                                },
                            })
                        );
                    };
                }

                // Connection successful
                this.isConnected = true;
                this.announceToScreenReader('Session started - speak when ready');

                // Initialize FSM for new session
                this.sessionState = 'IDLE';
                this.stateTransitionHistory = [];
                console.log('🔄 FSM initialized: IDLE → awaiting user input');

                this.setStatus('connected', 'Connected');
                this.talkButton.disabled = false;
                this.talkButton.classList.add('active');
                this.talkButton.setAttribute('aria-pressed', 'true');
                this.buttonText.textContent = 'Listening...';
                this.breathingGuide.classList.add('active');
                this.updateBreathText('Speak when ready...');

                // Add session-active class to body for UI state
                document.body.classList.add('session-active');

                // Show session UI controls
                this.updateSessionUI(true);

                // Start session timer
                this.startSessionTimer();

                // Show latency badge
                const latencyBadge = document.getElementById('latencyBadge');
                if (latencyBadge) latencyBadge.style.display = 'flex';

                // Resume preloaded audio context
                if (this.playbackContext?.state === 'suspended') {
                    this.playbackContext.resume();
                }

                // Start breathing animation
                this.startBreathingAnimation();

                // Add haptic feedback on mobile
                if (navigator.vibrate) {
                    navigator.vibrate([50, 30, 50]);
                }

                console.log('✅ Connected to Gemini Live API');
                this.playStartChime(); // Play start sound cue
                this.showToast('🎙️ Session started - speak now!');

                // Start Keep-Alive Ping (every 10 seconds)
                // This prevents the connection from closing during long periods of silence/listening
                if (this.pingInterval) clearInterval(this.pingInterval);
                this.pingInterval = setInterval(() => {
                    if (this.websocket?.readyState === WebSocket.OPEN) {
                        this.websocket.send(JSON.stringify({ type: "ping" }));
                    }
                }, 10000);
            };

            this.websocket.onmessage = (event) => {
                this.handleGeminiMessage(event);
            };

            this.websocket.onerror = (error) => {
                console.error('❌ WebSocket error:', error);
                this.setStatus('error', 'Connection Lost');
                this.showToast('⚠️ Connection error', 'error');
            };

            this.websocket.onclose = (event) => {
                console.log('📨 WebSocket closed:', event.code, event.reason);

                // Show specific error messages based on close code
                if (event.code === 1008 || event.code === 1003) {
                    this.setStatus('error', 'API Error');
                    this.showError('Invalid API key or API access denied. Check your Gemini API key.');
                } else if (event.code === 1011) {
                    this.setStatus('error', 'Quota Exceeded');
                    this.showError('API quota exceeded. Please check your Gemini API plan at https://aistudio.google.com/apikey');
                } else if (event.code === 1006 && this.isConnected) {
                    // Unexpected close - attempt reconnect
                    this.setStatus('error', 'Connection Lost');
                    this.showToast('⚠️ Connection lost', 'warning');
                    this.attemptReconnect();
                    return;
                } else if (event.code !== 1000 && event.code !== 1001) {
                    // Only show error if not an intentional disconnect
                    if (!this.intentionalDisconnect) {
                        this.setStatus('error', 'Connection Lost');
                        this.showError(`Connection closed: ${event.reason || 'Unknown error'} (code: ${event.code})`);
                    }
                }

                if (this.isConnected) {
                    this.disconnect();
                }
            };

        } catch (error) {
            console.error('❌ Connection failed:', error);
            this.setStatus('error', 'Connection failed');

            // Provide helpful error messages
            let errorMsg = error.message;
            if (error.name === 'NotAllowedError' || error.message.includes('Permission')) {
                errorMsg = 'Microphone access denied. Please allow microphone access in your browser settings and try again.';
            } else if (error.name === 'NotFoundError') {
                errorMsg = 'No microphone found. Please connect a microphone and try again.';
            }

            this.showError(errorMsg);
            this.talkButton.disabled = false;
            this.buttonText.textContent = 'Start Session';
            this.disconnect();
        }
    }

    // ========================================================================
    // SEND SETUP MESSAGE - AGENT PERSONALITY & SYSTEM PROMPT
    // ========================================================================
    // This is where you customize the agent's personality and behavior.
    // See CUSTOMIZATION_GUIDE.md for examples of different personas.

    sendSetupMessage() {
        // ====================================================================
        // NOTE: Backend (app.py) handles all Gemini configuration including:
        // - Model selection (gemini-2.5-flash-native-audio-preview)
        // - System prompt (from SYSTEM_PROMPTS)
        // - Voice config (from AGENT_CONFIG)
        // - Tool definitions (update_session_state)
        // 
        // This function now only logs connection status. The frontend just
        // sends audio and receives audio - all config is server-side.
        // ====================================================================

        console.log('⚙️ Connected to backend proxy - backend handles Gemini configuration');
        console.log('📋 Frontend ready to send/receive audio');

        // No setup message needed - backend configures Gemini session
        // The backend will send { setupComplete: true } when ready
    }

    sendWarmupMessage() {
        // Send a brief text to warm up the model's response pipeline
        // This primes the model so the first real response is faster
        const warmupMessage = {
            clientContent: {
                turns: [{
                    role: "user",
                    parts: [{ text: "Hello" }]
                }],
                turnComplete: true
            }
        };
        this.websocket.send(JSON.stringify(warmupMessage));
        console.log('🔥 Warmup message sent to prime model');
    }

    async handleGeminiMessage(event) {
        this.lastHeartbeat = Date.now();
        this.hasTriggeredSafety = false; // Reset safety flag on activity

        try {
            let response;

            // Handle binary data (Blob) - convert to text/JSON
            if (event.data instanceof Blob) {
                const arrayBuffer = await event.data.arrayBuffer();
                const text = new TextDecoder().decode(arrayBuffer);
                try {
                    response = JSON.parse(text);
                } catch {
                    // Unexpected binary data - log and ignore to prevent double audio
                    console.log('⚠️ Received unexpected binary data, size:', arrayBuffer.byteLength);
                    return;
                }
            } else {
                response = JSON.parse(event.data);
            }

            console.log('📩 Gemini response:', response);

            // Handle errors from Gemini
            if (response.error) {
                console.error('❌ Gemini error:', response.error);
                this.showError(`Gemini error: ${response.error.message || JSON.stringify(response.error)}`);
                return;
            }

            // Handle Server-Side FSM State Changes (Function Calling)
            if (response.type === 'STATE_CHANGE') {
                console.log('🔄 Server triggered state change:', response.state);
                this.transitionState(response.state, response.reason);
                return;
            }

            // Handle setup complete
            if (response.setupComplete) {
                console.log('✅ Gemini session configured - ready for voice input!');
                // Skip warmup message for faster startup - first real message will warm up the model
                return;
            }

            // Handle server content (audio response)
            if (response.serverContent) {
                const content = response.serverContent;
                console.log('📦 Server content:', JSON.stringify(content).substring(0, 200));

                // Handle input transcript (what user said)
                if (content.inputTranscript) {
                    console.log('🎤 User transcript:', content.inputTranscript);
                    this.updateUserTranscript(content.inputTranscript);

                    // Keyword-triggered ambient sound shifts
                    this.analyzeKeywordsForAmbient(content.inputTranscript);

                    // Reset activity timer on user input
                    this.resetActivityTimer();

                    // FSM: Process user feedback during RESET_COMPLETE state
                    if (this.sessionState === 'RESET_COMPLETE') {
                        console.log('🔍 In RESET_COMPLETE state - waiting for model function call...');
                        // Logic moved to Gemini Function Calling (see update_session_state tool)
                    }
                }

                // Handle output transcript (what AI said as text)
                if (content.outputTranscript) {
                    console.log('📝 Output transcript:', content.outputTranscript);
                    this.updateAgentTranscript(content.outputTranscript);
                }

                // Check if model is speaking
                if (content.modelTurn?.parts) {
                    console.log('🎤 Model turn parts:', content.modelTurn.parts.length);
                    for (const part of content.modelTurn.parts) {
                        console.log('📄 Part keys:', Object.keys(part));

                        // Handle audio - check multiple possible structures
                        if (part.inlineData) {
                            console.log('🔊 Inline data found, mimeType:', part.inlineData.mimeType);
                            if (part.inlineData.data) {
                                this.speechStartTime = this.speechStartTime || Date.now();

                                // Measure latency on first audio chunk
                                if (!this.firstResponseTime) {
                                    this.firstResponseTime = Date.now();
                                    const latency = this.firstResponseTime - (this.userSpeechEndTime || this.speechStartTime);
                                    this.latencyDisplay.textContent = `${latency}ms`;
                                    this.latencyDisplay.className = 'latency ' + (latency < 1000 ? 'good' : 'slow');
                                    console.log(`⏱️ Response latency: ${latency}ms`);

                                    // Update connection quality
                                    this.updateConnectionQuality(latency);
                                }

                                this.updateBreathText('Breathe...');
                                this.breathingGuide.classList.add('speaking');
                                this.breathingGuide.classList.remove('listening');
                                this.buttonText.textContent = 'Breathe';

                                // Play audio
                                console.log('▶️ Playing audio chunk...');
                                this.playAudioChunk(part.inlineData.data, part.inlineData.mimeType);
                            }
                        }

                        // Handle text transcript
                        if (part.text) {
                            console.log('📝 Text:', part.text.substring(0, 50));
                            this.updateAgentTranscript(part.text);
                        }
                    }
                }

                // Handle turn complete
                if (content.turnComplete) {
                    console.log('✅ Turn complete');
                    this.finalizeAgentTranscript();
                    this.speechStartTime = null;
                    this.firstResponseTime = null;

                    // Model finished speaking; ready for next user turn
                    this.isThinking = false;

                    // Reset activity timer for check-in feature
                    this.resetActivityTimer();

                    // Flush any remaining audio in jitter buffer
                    this.flushJitterBuffer();

                    setTimeout(() => {
                        if (!this.currentAudioSource) {
                            this.updateBreathText('Speak when ready...');
                            this.breathingGuide?.classList.remove('speaking');
                            this.breathingGuide?.classList.remove('listening');
                            if (this.buttonText) this.buttonText.textContent = 'Listening...';
                        }
                    }, 500);
                }

                // Handle interrupted - user started speaking
                if (content.interrupted) {
                    console.log('🛑 Response interrupted by user');
                    this.stopCurrentAudio();
                    this.finalizeAgentTranscript();
                    this.updateBreathText('Listening...');
                    this.breathingGuide.classList.remove('speaking');
                    this.breathingGuide.classList.add('listening');
                }
            }

            // Handle tool calls from backend (STATE_CHANGE already handled above at line 2286)
            if (response.toolCall) {
                console.log('🔧 Tool call received:', response.toolCall);
                // Handle update_session_state (backend tool name)
                const functionCalls = response.toolCall.functionCalls;
                if (functionCalls && functionCalls.length > 0) {
                    for (const fc of functionCalls) {
                        if (fc.name === 'update_session_state') {
                            const args = fc.args;
                            const nextState = args.next_state || args.newState;
                            const reason = args.reason || '';
                            console.log(`🔄 Session State Transition: ${nextState} (${reason})`);
                            this.transitionState(nextState, reason);
                        }
                    }
                }
            }

        } catch (e) {
            console.error('Failed to parse Gemini message:', e);
        }
    }

    startSafetyMonitor() {
        if (this.safetyInterval) clearInterval(this.safetyInterval);
        this.lastHeartbeat = Date.now();

        this.safetyInterval = setInterval(() => {
            if (!this.isConnected) return;

            // PREVENT FALSE POSITIVES:
            // If we are IDLE (waiting for user) OR the user is currently speaking,
            // we don't expect messages from Gemini, so we shouldn't trigger the safety timeout.
            if ((this.sessionState === 'IDLE' && !this.isThinking) || this.isUserSpeaking) {
                this.lastHeartbeat = Date.now();
            }

            // Keep-Alive Ping (every 20s)
            const now = Date.now();
            if (!this.lastPingTime || now - this.lastPingTime > 20000) {
                if (this.websocket?.readyState === WebSocket.OPEN) {
                    this.websocket.send(JSON.stringify({ type: "ping" }));
                    this.lastPingTime = now;
                    // console.log('💓 Sent keep-alive ping');
                }
            }

            const elapsed = now - this.lastHeartbeat;

            // UI Warning
            const latencyBadge = document.getElementById('latencyBadge');
            if (elapsed > 3000) {
                if (latencyBadge) latencyBadge.style.color = '#fbbf24'; // Warning Amber
            } else {
                if (latencyBadge) latencyBadge.style.color = ''; // Reset
            }

            // Critical Failure
            if (elapsed > 8000) { // 8s timeout
                // Trigger Safety Protocol
                console.warn('⚠️ Connection timeout - Triggering Safety Protocol');
                this.handleConnectionLoss();
            }
        }, 1000);
    }

    handleConnectionLoss() {
        if (this.hasTriggeredSafety) return;
        this.hasTriggeredSafety = true;

        // Announce locally via TTS
        if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel(); // Stop any pending
            const fallback = new SpeechSynthesisUtterance("Connection lost. Keep breathing slowly. I am right here.");
            fallback.rate = 0.85;
            fallback.pitch = 0.9;
            window.speechSynthesis.speak(fallback);
        }

        this.disconnect();
        this.showToast('⚠️ Connection lost - Safety Mode Active', 'error');
    }

    floatTo16BitPCM(float32Array) {
        const buffer = new ArrayBuffer(float32Array.length * 2);
        const view = new DataView(buffer);
        for (let i = 0; i < float32Array.length; i++) {
            let s = Math.max(-1, Math.min(1, float32Array[i]));
            view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        }
        return new Int16Array(buffer);
    }

    arrayBufferToBase64(buffer) {
        let binary = '';
        const bytes = new Uint8Array(buffer);
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }

    base64ToArrayBuffer(base64) {
        try {
            // Handle URL-safe base64
            const normalizedBase64 = base64.replace(/-/g, '+').replace(/_/g, '/');
            const binaryString = atob(normalizedBase64);
            const bytes = new Uint8Array(binaryString.length);
            for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
            }
            return bytes.buffer;
        } catch (e) {
            console.error('❌ Failed to decode base64:', e);
            return null;
        }
    }

    async initPlaybackContext() {
        // Create playback context if needed
        if (!this.playbackContext || this.playbackContext.state === 'closed') {
            try {
                this.playbackContext = new (window.AudioContext || window.webkitAudioContext)({
                    sampleRate: 24000,
                    latencyHint: 'interactive'
                });

                console.log('🔊 Playback context created');
            } catch (e) {
                console.error('❌ Failed to create playback context:', e);
                return false;
            }
        }

        // Ensure analyser exists (may not exist if context was preloaded)
        if (!this.playbackAnalyser) {
            this.playbackAnalyser = this.playbackContext.createAnalyser();
            this.playbackAnalyser.fftSize = 256;
            this.playbackAnalyser.smoothingTimeConstant = 0.8;
            this.playbackAnalyser.connect(this.playbackContext.destination);

            // Reset audio nodes when creating new analyser
            this.nextPlayTime = null;
            this.audioQueue = [];
            this.isPlaying = false;
            this.playbackRate = null; // Force recreation of GainNode

            console.log('🔊 Playback analyser created');
        }

        // Resume if suspended (browser autoplay policy)
        if (this.playbackContext.state === 'suspended') {
            try {
                await this.playbackContext.resume();
                console.log('▶️ Playback context resumed');
            } catch (e) {
                console.error('❌ Failed to resume playback context:', e);
                return false;
            }
        }

        return true;
    }

    async playAudioChunk(base64Data, mimeType) {
        try {
            // Step 1: Validate input
            if (!base64Data || typeof base64Data !== 'string') {
                console.warn('⚠️ Invalid audio data received');
                return;
            }

            // Step 2: Exit thinking state when first audio arrives
            if (this.isThinking) {
                this.setThinkingState(false);
                this.breathingGuide.classList.add('speaking');
                this.announceToScreenReader('Agent speaking');
            }

            // Step 3: Initialize playback context
            const contextReady = await this.initPlaybackContext();
            if (!contextReady) {
                console.error('❌ Failed to initialize playback context');
                return;
            }

            // Step 4: Decode base64 to array buffer
            const audioData = this.base64ToArrayBuffer(base64Data);
            if (!audioData || audioData.byteLength === 0) {
                return;
            }

            // Step 5: Convert PCM16 to Float32
            const pcm16 = new Int16Array(audioData);
            if (pcm16.length === 0) {
                return;
            }

            const float32 = new Float32Array(pcm16.length);
            for (let i = 0; i < pcm16.length; i++) {
                const sample = pcm16[i] / 32768.0;
                float32[i] = Math.max(-1, Math.min(1, sample));
            }

            // Calculate chunk duration
            const sampleRate = 24000;
            const chunkDuration = float32.length / sampleRate;

            // OPTIMIZED JITTER BUFFER: Lower thresholds for faster response
            // Reduced to minimize latency while maintaining smooth playback
            const MIN_PLAY_DURATION = 0.2; // 200ms minimum for first chunk (was 600ms)
            const SUBSEQUENT_THRESHOLD = 0.1; // 100ms for subsequent chunks (was 400ms)
            const INITIAL_DELAY = 0.05; // 50ms initial delay (was 200ms)

            // Initialize jitter buffer if needed
            if (!this.jitterBuffer) {
                this.jitterBuffer = [];
                this.jitterBufferDuration = 0;
                this.isFirstAudioChunk = true;
            }

            // Add chunk to jitter buffer
            this.jitterBuffer.push(float32);
            this.jitterBufferDuration += chunkDuration;

            // Set up a timeout to flush the buffer if no more audio arrives
            // This ensures the last portion of audio always gets played
            if (this.jitterFlushTimeout) {
                clearTimeout(this.jitterFlushTimeout);
            }
            this.jitterFlushTimeout = setTimeout(() => {
                if (this.jitterBuffer && this.jitterBuffer.length > 0 && this.jitterBufferDuration > 0) {
                    console.log(`⏰ Timeout flush triggered with ${(this.jitterBufferDuration * 1000).toFixed(0)}ms`);
                    this.flushJitterBuffer();
                }
            }, 300); // Flush after 300ms of no new audio

            // Use larger threshold for first chunk to build up enough buffer
            const threshold = this.isFirstAudioChunk ? MIN_PLAY_DURATION : SUBSEQUENT_THRESHOLD;

            if (this.jitterBufferDuration < threshold) {
                console.log(`🔊 Buffering: ${(this.jitterBufferDuration * 1000).toFixed(0)}ms accumulated`);
                return; // Wait for more audio
            }

            // Clear the timeout since we're playing now
            if (this.jitterFlushTimeout) {
                clearTimeout(this.jitterFlushTimeout);
                this.jitterFlushTimeout = null;
            }

            this.isFirstAudioChunk = false;

            // Merge all buffered chunks into one
            const totalSamples = this.jitterBuffer.reduce((sum, arr) => sum + arr.length, 0);
            const mergedFloat32 = new Float32Array(totalSamples);
            let offset = 0;
            for (const chunk of this.jitterBuffer) {
                mergedFloat32.set(chunk, offset);
                offset += chunk.length;
            }

            // Clear jitter buffer
            const bufferedDuration = this.jitterBufferDuration;
            this.jitterBuffer = [];
            this.jitterBufferDuration = 0;

            // Step 6: Create audio buffer with merged data
            const audioBuffer = this.playbackContext.createBuffer(1, mergedFloat32.length, sampleRate);
            audioBuffer.getChannelData(0).set(mergedFloat32);

            // Step 7: Create and configure source
            const source = this.playbackContext.createBufferSource();
            source.buffer = audioBuffer;

            // Step 8: Connect to analyser
            if (!this.playbackAnalyser) {
                console.error('❌ playbackAnalyser is null!');
                return;
            }
            source.connect(this.playbackAnalyser);

            // Step 9: Schedule playback with improved timing
            const now = this.playbackContext.currentTime;
            const minBuffer = INITIAL_DELAY; // Use initial delay for better scheduling

            if (!this.nextPlayTime || this.nextPlayTime < now) {
                this.nextPlayTime = now + minBuffer;
            }

            const startTime = this.nextPlayTime;
            source.start(startTime);
            this.nextPlayTime = startTime + audioBuffer.duration;

            // Track for interruption
            this.currentAudioSource = source;

            // Clean up when done
            source.onended = () => {
                if (this.currentAudioSource === source) {
                    this.currentAudioSource = null;
                    // Mark when speech ended for echo cancellation grace period
                    this.lastSpeechEndTime = Date.now();

                    if (this.breathingGuide) {
                        this.breathingGuide.classList.remove('speaking');
                    }
                }
            };

            source.onerror = (e) => {
                console.error('❌ Audio source playback error:', e);
                this.currentAudioSource = null;
            };

            console.log(`🔊 Playing ${(audioBuffer.duration * 1000).toFixed(0)}ms audio @ ${startTime.toFixed(3)}s`);

        } catch (e) {
            console.error('❌ Error playing audio chunk:', e?.message || e);
            this.nextPlayTime = null;
            this.jitterBuffer = [];
            this.jitterBufferDuration = 0;
            this.isFirstAudioChunk = true;
        }
    }

    stopCurrentAudio() {
        // Stop any playing audio
        if (this.currentAudioSource) {
            try {
                this.currentAudioSource.stop();
            } catch (e) {
                // Ignore - source may have already stopped
            }
            this.currentAudioSource = null;
        }

        // FORCE CLEANUP of UI state
        // This is critical because onended won't run its cleanup if we nullify currentAudioSource
        if (this.breathingGuide) {
            this.breathingGuide.classList.remove('speaking');
        }

        // Clear the queue and reset timing
        this.audioQueue = [];
        this.nextPlayTime = null;
        this.isPlaying = false;

        // Clear jitter buffer to prevent stale audio
        this.jitterBuffer = [];
        this.jitterBufferDuration = 0;
        this.isFirstAudioChunk = true;

        // Clear any pending flush timeout
        if (this.jitterFlushTimeout) {
            clearTimeout(this.jitterFlushTimeout);
            this.jitterFlushTimeout = null;
        }

        console.log('⏹️ Audio stopped');
    }

    async flushJitterBuffer() {
        // Play any remaining buffered audio when turn completes
        if (!this.jitterBuffer || this.jitterBuffer.length === 0) {
            return;
        }

        try {
            const contextReady = await this.initPlaybackContext();
            if (!contextReady || !this.playbackAnalyser) {
                this.jitterBuffer = [];
                this.jitterBufferDuration = 0;
                return;
            }

            // Merge all buffered chunks
            const totalSamples = this.jitterBuffer.reduce((sum, arr) => sum + arr.length, 0);
            if (totalSamples === 0) {
                this.jitterBuffer = [];
                this.jitterBufferDuration = 0;
                return;
            }

            const mergedFloat32 = new Float32Array(totalSamples);
            let offset = 0;
            for (const chunk of this.jitterBuffer) {
                mergedFloat32.set(chunk, offset);
                offset += chunk.length;
            }

            // Clear buffer
            const duration = this.jitterBufferDuration;
            this.jitterBuffer = [];
            this.jitterBufferDuration = 0;

            // Create and play
            const sampleRate = 24000;
            const audioBuffer = this.playbackContext.createBuffer(1, mergedFloat32.length, sampleRate);
            audioBuffer.getChannelData(0).set(mergedFloat32);

            const source = this.playbackContext.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(this.playbackAnalyser);

            const now = this.playbackContext.currentTime;
            const startTime = (this.nextPlayTime && this.nextPlayTime > now) ? this.nextPlayTime : now + 0.02;
            source.start(startTime);
            this.nextPlayTime = startTime + audioBuffer.duration;

            this.currentAudioSource = source;
            source.onended = () => {
                if (this.currentAudioSource === source) {
                    this.currentAudioSource = null;
                    if (this.breathingGuide) {
                        this.breathingGuide.classList.remove('speaking');
                    }
                }
            };

            console.log(`🔊 Flushed ${(duration * 1000).toFixed(0)}ms remaining audio`);
        } catch (e) {
            console.error('❌ Error flushing jitter buffer:', e);
            this.jitterBuffer = [];
            this.jitterBufferDuration = 0;
        }
    }

    cleanupAudio() {
        // Stop any playing audio
        this.stopCurrentAudio();

        // Close playback context
        if (this.playbackContext && this.playbackContext.state !== 'closed') {
            try {
                this.playbackContext.close();
            } catch (e) {
                // Ignore close errors
            }
        }
        this.playbackContext = null;
        this.playbackAnalyser = null;
    }

    updateSession() {
        // Gemini Live API doesn't support live session updates
        // Stop current audio to prevent issues
        this.stopCurrentAudio();

        // Settings will be applied on next connection
        console.log('⚠️ Session settings saved - will apply on next connection');
        this.showToast('Settings saved. Click "Stop" then "Start" to apply.', 'info');
    }

    // Legacy handler - kept for reference but not used with Gemini
    handleRealtimeEvent(event) {
        console.log('📩 Event:', event.type);
    }

    // User transcript handling
    updateUserTranscript(text) {
        // Add user's spoken text to transcript
        if (text && text.trim()) {
            console.log('👤 User said:', text);

            if (this.currentUserEntry) {
                // Update placeholder
                const contentEl = this.currentUserEntry.querySelector('.entry-text');
                if (contentEl) {
                    contentEl.textContent = text.trim();
                    contentEl.classList.remove('streaming');
                }
                this.currentUserEntry.classList.remove('speaking');
                this.currentUserEntry = null;
            } else {
                // Create new entry
                this.addTranscriptEntry('user', text.trim(), false);
            }
        }
    }

    updateAgentTranscript(delta) {
        this.currentAgentText += delta;

        if (!this.currentAgentEntry) {
            this.currentAgentEntry = this.addTranscriptEntry('agent', this.currentAgentText, true);
        } else {
            const contentEl = this.currentAgentEntry.querySelector('.content, .entry-text');
            if (contentEl) {
                contentEl.textContent = this.currentAgentText;
            }
        }

        // Auto-scroll
        this.transcript.scrollTop = this.transcript.scrollHeight;
    }

    finalizeAgentTranscript(fullText) {
        if (this.currentAgentEntry) {
            const contentEl = this.currentAgentEntry.querySelector('.content, .entry-text');
            if (contentEl) {
                contentEl.textContent = fullText || this.currentAgentText;
                contentEl.classList.remove('streaming');
            }
            // Remove speaking class
            this.currentAgentEntry.classList.remove('speaking');
        }
        this.currentAgentEntry = null;
        this.currentAgentText = '';

        // Hide typing indicator
        this.hideTypingIndicator();
    }

    addTranscriptEntry(role, text, isStreaming = false) {
        // Remove placeholder/empty message if exists
        const placeholder = this.transcript.querySelector('.transcript-placeholder, .transcript-empty');
        if (placeholder) placeholder.remove();

        // Get timestamp
        const now = new Date();
        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        const entry = document.createElement('div');
        entry.className = `transcript-entry ${role}${isStreaming ? ' speaking' : ''}`;

        // Apply dynamic styling based on agent style (only for agent messages)
        if (role === 'agent') {
            switch (this.config.style) {
                case 'grounding':
                    entry.classList.add('style-grounding'); // Light green, nurturing
                    break;
                case 'directive':
                    entry.classList.add('style-directive'); // White, bolder font
                    break;
                case 'gentle':
                    entry.classList.add('style-gentle'); // Light grey, smaller font
                    break;
            }
        }

        entry.innerHTML = `
            <div class="entry-avatar">${role === 'user' ? '👤' : '🌿'}</div>
            <div class="entry-content">
                <div class="entry-label">
                    ${role === 'user' ? 'You' : 'Soma'}
                    <span class="entry-time">${timeStr}</span>
                </div>
                <div class="entry-text${isStreaming ? ' streaming' : ''}">${text}</div>
            </div>
        `;

        this.transcript.appendChild(entry);
        this.transcript.scrollTop = this.transcript.scrollHeight;

        // Update message count
        this.updateMessageCount();

        // Show typing indicator for agent messages
        if (role === 'agent' && isStreaming) {
            this.showTypingIndicator();
        }

        return entry;
    }

    updateMessageCount() {
        const countEl = document.getElementById('messageCount');
        const transcriptSection = document.getElementById('transcriptSection');

        if (countEl) {
            const entries = this.transcript.querySelectorAll('.transcript-entry');
            const count = entries.length;
            if (count > 0) {
                countEl.textContent = `${count} message${count !== 1 ? 's' : ''}`;
                countEl.classList.add('visible');
                // Add has-messages class for ghost chat box effect
                if (transcriptSection) {
                    transcriptSection.classList.add('has-messages');
                }
            } else {
                countEl.classList.remove('visible');
                // Remove has-messages class when empty
                if (transcriptSection) {
                    transcriptSection.classList.remove('has-messages');
                }
            }
        }
    }

    showTypingIndicator() {
        const indicator = document.getElementById('typingIndicator');
        const footer = document.getElementById('transcriptFooter');
        if (indicator && footer) {
            indicator.classList.add('visible');
            footer.classList.add('visible');
        }
    }

    hideTypingIndicator() {
        const indicator = document.getElementById('typingIndicator');
        const footer = document.getElementById('transcriptFooter');
        if (indicator && footer) {
            indicator.classList.remove('visible');
            footer.classList.remove('visible');
        }
    }

    clearTranscript() {
        this.transcript.innerHTML = `
            <div class="transcript-empty">
                <div class="empty-visual">
                    <div class="empty-rings">
                        <div class="empty-ring"></div>
                        <div class="empty-ring"></div>
                    </div>
                    <div class="empty-icon">💭</div>
                </div>
                <p>Your conversation will appear here</p>
                <span class="empty-hint">Start a session to begin your calming journey</span>
            </div>
        `;
        this.updateMessageCount();
        this.hideTypingIndicator();
    }

    disconnect() {
        console.log('🔌 Disconnecting...');
        // console.trace('Disconnect called from:'); // Debugging aid

        // Mark as intentional disconnect to prevent error modal in onclose
        this.intentionalDisconnect = true;

        // Stop any playing audio first
        this.cleanupAudio();

        // Hide typing indicator ("Soma is responding...")
        this.hideTypingIndicator();

        // Reset thinking state
        this.isThinking = false;

        // Stop session timer
        this.stopSessionTimer();

        // Hide connection quality indicator
        const qualityEl = document.getElementById('connectionQuality');
        if (qualityEl) qualityEl.style.display = 'none';

        // Hide latency badge
        const latencyBadge = document.getElementById('latencyBadge');
        if (latencyBadge) latencyBadge.style.display = 'none';

        // Reset latency history
        this.latencyHistory = [];

        // Close WebSocket
        if (this.websocket) {
            try {
                this.websocket.close();
            } catch (e) { }
            this.websocket = null;
        }

        // Clear ping interval
        if (this.pingInterval) {
            clearInterval(this.pingInterval);
            this.pingInterval = null;
        }

        // Stop audio input processing
        if (this.scriptProcessor) {
            try {
                this.scriptProcessor.disconnect();
            } catch (e) { }
            this.scriptProcessor = null;
        }

        // Close input audio context
        if (this.audioContext && this.audioContext.state !== 'closed') {
            try {
                this.audioContext.close();
            } catch (e) { }
        }
        this.audioContext = null;

        // Stop microphone
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(track => {
                try {
                    track.stop();
                } catch (e) { }
            });
            this.mediaStream = null;
        }

        // Reset state
        this.isConnected = false;
        this.isPaused = false;
        this.pausedAt = null;
        this.pausedDuration = 0;
        this.speechStartTime = null;
        this.firstResponseTime = null;
        this.userSpeechEndTime = null;
        this.reconnectAttempts = 0;

        // Reset FSM state
        this.sessionState = 'IDLE';
        this.currentSessionScriptId = null;
        this.currentUserEntry = null;
        console.log('🔄 FSM reset to IDLE state');

        // Hide session UI controls
        this.updateSessionUI(false);

        // Update UI
        this.setStatus('ready', 'Ready to connect');
        this.talkButton.classList.remove('active');
        this.talkButton.setAttribute('aria-pressed', 'false');
        this.talkButton.disabled = false;
        this.buttonText.textContent = 'Start Session';
        this.breathingGuide.classList.remove('active', 'listening', 'speaking');
        this.updateBreathText('Tap to begin');

        // Remove session-active class from body
        document.body.classList.remove('session-active');

        // Stop breathing animation
        this.stopBreathingAnimation();

        this.latencyDisplay.textContent = '--';
        this.latencyDisplay.className = 'latency';

        // Reset analyser
        this.analyser = null;

        // Haptic feedback on mobile
        if (navigator.vibrate) {
            navigator.vibrate(100);
        }

        // Show post-session check-in if session was longer than 30 seconds
        const sessionDuration = this.sessionStartTime ? (Date.now() - this.sessionStartTime) / 1000 : 0;
        if (sessionDuration > 30) {
            setTimeout(() => this.showCheckinModal(), 500);
        }

        // Play gentle closing chime
        this.playTransitionChime();

        console.log('✅ Disconnected');
    }

    setStatus(status, text) {
        // Support both old and new class names
        this.statusIndicator.className = 'status-indicator status-pill';

        if (status === 'connected') {
            this.statusIndicator.classList.add('connected');
        } else if (status === 'connecting') {
            this.statusIndicator.classList.add('connecting');
        } else if (status === 'error') {
            this.statusIndicator.classList.add('error');
        }

        // Support both old and new text element selectors
        const textEl = this.statusIndicator.querySelector('.text, .status-text');
        if (textEl) {
            textEl.textContent = text;
        }
    }

    updateBreathText(text) {
        // Support multiple UI structures
        if (this.breathText) {
            // New UI with .phase-label inside
            const phaseLabel = this.breathText.querySelector('.phase-label');
            if (phaseLabel) {
                phaseLabel.textContent = text;
            } else {
                this.breathText.textContent = text;
            }
        }
        // Legacy UI with .breath-text
        const breathTextEl = this.breathingGuide?.querySelector('.breath-text');
        if (breathTextEl) {
            breathTextEl.textContent = text;
        }
    }

    // ========================================================================
    // AUDIO VISUALIZATION
    // ========================================================================

    setupVisualizer() {
        const canvas = this.visualizer;
        const ctx = canvas.getContext('2d');

        // Handle resize
        const resize = () => {
            const dpr = window.devicePixelRatio || 1;
            canvas.width = canvas.offsetWidth * dpr;
            canvas.height = canvas.offsetHeight * dpr;
            ctx.scale(dpr, dpr);
        };
        resize();
        window.addEventListener('resize', resize);

        // Animation loop
        const draw = () => {
            const width = canvas.offsetWidth;
            const height = canvas.offsetHeight;

            ctx.clearRect(0, 0, width, height);

            if (this.analyser && this.isConnected) {
                // Real audio visualization
                const bufferLength = this.analyser.frequencyBinCount;
                const dataArray = new Uint8Array(bufferLength);
                this.analyser.getByteFrequencyData(dataArray);

                // Draw frequency bars as smooth wave
                ctx.beginPath();
                ctx.strokeStyle = 'rgba(74, 158, 255, 0.6)';
                ctx.lineWidth = 2;

                const sliceWidth = width / bufferLength * 2.5;
                let x = 0;

                for (let i = 0; i < bufferLength; i++) {
                    const v = dataArray[i] / 255;
                    const y = height / 2 + (v - 0.5) * height * 0.8;

                    if (i === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                    x += sliceWidth;
                }

                ctx.stroke();

                // Add glow effect
                ctx.beginPath();
                ctx.strokeStyle = 'rgba(74, 232, 154, 0.3)';
                ctx.lineWidth = 4;
                x = 0;

                for (let i = 0; i < bufferLength; i++) {
                    const v = dataArray[i] / 255;
                    const y = height / 2 + (v - 0.5) * height * 0.6;

                    if (i === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                    x += sliceWidth;
                }
                ctx.stroke();

            } else {
                // Ambient animation when not connected (reduced amplitude for calm effect)
                const time = Date.now() / 1000;

                ctx.beginPath();
                ctx.strokeStyle = 'rgba(74, 158, 255, 0.15)'; // Softer opacity
                ctx.lineWidth = 1.5;

                for (let x = 0; x < width; x += 3) {
                    const y = height / 2 +
                        Math.sin(x * 0.02 + time) * 8 +  // Reduced from 15
                        Math.sin(x * 0.01 + time * 0.7) * 5 +  // Reduced from 10
                        Math.sin(x * 0.005 + time * 0.3) * 4;  // Reduced from 8

                    if (x === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                ctx.stroke();

                // Second wave
                ctx.beginPath();
                ctx.strokeStyle = 'rgba(74, 232, 154, 0.1)';
                ctx.lineWidth = 1;

                for (let x = 0; x < width; x += 3) {
                    const y = height / 2 +
                        Math.sin(x * 0.015 + time * 1.2) * 12 +
                        Math.sin(x * 0.008 + time * 0.5) * 8;

                    if (x === 0) {
                        ctx.moveTo(x, y);
                    } else {
                        ctx.lineTo(x, y);
                    }
                }
                ctx.stroke();
            }

            requestAnimationFrame(draw);
        };

        draw();
    }

    connectInputToVisualizer(stream) {
        try {
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            }

            const source = this.audioContext.createMediaStreamSource(stream);
            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 256;
            this.analyser.smoothingTimeConstant = 0.8;
            source.connect(this.analyser);
        } catch (e) {
            console.warn('Could not connect input to visualizer:', e);
        }
    }

    // ========================================================================
    // UI HELPERS
    // ========================================================================

    showError(message, title = 'Connection Issue') {
        const titleEl = this.errorModal.querySelector('h3');
        if (titleEl) titleEl.textContent = title;
        this.errorMessage.textContent = message;
        // Support both old and new modal class names
        this.errorModal.classList.add('show', 'active');
    }

    hideModal() {
        this.errorModal.classList.remove('show', 'active');
    }

    showToast(message, type = 'success') {
        this.toast.textContent = message;
        this.toast.className = 'toast ' + type;
        this.toast.classList.add('show');

        setTimeout(() => {
            this.toast.classList.remove('show');
        }, 3000);
    }

    // Special toast for emergency features
    showEmergencyToast(message) {
        // Remove existing emergency toast
        const existing = document.querySelector('.emergency-toast');
        if (existing) existing.remove();

        const toast = document.createElement('div');
        toast.className = 'emergency-toast';
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(-50%) translateY(-20px)';
            setTimeout(() => toast.remove(), 300);
        }, 4000);
    }

    // Show keyboard shortcuts modal
    showKeyboardShortcuts() {
        // Create modal if it doesn't exist
        let modal = document.getElementById('keyboardShortcutsModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'keyboardShortcutsModal';
            modal.className = 'keyboard-shortcuts-modal';
            modal.innerHTML = `
                <div class="shortcuts-content">
                    <div class="shortcuts-header">
                        <h3>⌨️ Keyboard Shortcuts</h3>
                        <button class="shortcuts-close" aria-label="Close">×</button>
                    </div>
                    <div class="shortcuts-list">
                        <div class="shortcut-row">
                            <kbd>Space</kbd>
                            <span>Start/Stop Session</span>
                        </div>
                        <div class="shortcut-row">
                            <kbd>Z</kbd>
                            <span>Toggle Zen Mode</span>
                        </div>
                        <div class="shortcut-row">
                            <kbd>D</kbd>
                            <span>Toggle Dimmer Mode</span>
                        </div>
                        <div class="shortcut-row">
                            <kbd>A</kbd>
                            <span>Toggle Ambient Sound</span>
                        </div>
                        <div class="shortcut-row">
                            <kbd>S</kbd>
                            <span>Toggle Settings Panel</span>
                        </div>
                        <div class="shortcut-row">
                            <kbd>Esc</kbd>
                            <span>Exit Zen Mode / Close Modal</span>
                        </div>
                        <div class="shortcut-row">
                            <kbd>?</kbd>
                            <span>Show This Help</span>
                        </div>
                    </div>
                    <p class="shortcuts-hint">Press any key to close</p>
                </div>
            `;
            document.body.appendChild(modal);

            // Close handlers
            modal.querySelector('.shortcuts-close').addEventListener('click', () => {
                modal.classList.remove('show');
            });

            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.classList.remove('show');
                }
            });

            // Close on any key press
            document.addEventListener('keydown', (e) => {
                if (modal.classList.contains('show')) {
                    modal.classList.remove('show');
                }
            }, { once: false });
        }

        modal.classList.add('show');
    }

    // ========================================================================
    // PWA INITIALIZATION
    // ========================================================================

    initPWA() {
        // Register service worker
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/service-worker.js')
                .then(registration => {
                    console.log('🔧 Service Worker registered:', registration.scope);
                })
                .catch(error => {
                    console.warn('Service Worker registration failed:', error);
                });
        }

        // Handle PWA install prompt
        let deferredPrompt;

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            deferredPrompt = e;

            // Show install prompt after a delay
            setTimeout(() => {
                const prompt = document.getElementById('pwaInstallPrompt');
                if (prompt && !localStorage.getItem('pwa-dismissed')) {
                    prompt.classList.add('show');
                }
            }, 5000);
        });

        // Install button click
        document.getElementById('pwaInstallBtn')?.addEventListener('click', async () => {
            if (deferredPrompt) {
                deferredPrompt.prompt();
                const { outcome } = await deferredPrompt.userChoice;
                console.log('PWA install outcome:', outcome);
                deferredPrompt = null;
            }
            document.getElementById('pwaInstallPrompt')?.classList.remove('show');
        });

        // Dismiss button click
        document.getElementById('pwaDismissBtn')?.addEventListener('click', () => {
            document.getElementById('pwaInstallPrompt')?.classList.remove('show');
            localStorage.setItem('pwa-dismissed', 'true');
        });

        // Handle app installed
        window.addEventListener('appinstalled', () => {
            console.log('🎉 PWA installed!');
            this.showToast('📲 App installed successfully!');
        });
    }

    // ========================================================================
    // AUDIO WORKER INITIALIZATION
    // ========================================================================

    initAudioPipeline() {
        // Initialize VAD Worker
        this.vadAvailable = false; // Will be set true when VAD loads successfully

        if (window.Worker) {
            try {
                this.vadWorker = new Worker('/vad-worker.js?v=2.2');

                this.vadWorker.onmessage = (e) => {
                    const { type, probability } = e.data;
                    if (type === 'loaded') {
                        console.log('✅ VAD Worker loaded - speech detection active');
                        this.vadAvailable = true;
                    }
                    if (type === 'error') {
                        console.warn('⚠️ VAD unavailable - using always-on audio mode');
                        this.vadAvailable = false;
                        // Show toast to user
                        this.showToast('Voice detection unavailable - using continuous mode', 'info');
                    }
                    if (type === 'vad_prob') {
                        this.handleVadProb(probability);
                    }
                };
            } catch (error) {
                console.warn('Could not initialize VAD Worker - using always-on mode:', error);
                this.vadAvailable = false;
            }
        } else {
            console.warn('Web Workers not supported - using always-on mode');
            this.vadAvailable = false;
        }
    }

    handleVadProb(prob) {
        this.speechProb = prob;

        // CRITICAL: Ignore VAD if agent is speaking (or recently spoke) to prevent echo self-interruption
        // This 'grace period' covers the gap between audio chunks where VAD might trigger on echo
        const isAgentSpeaking = !!this.currentAudioSource ||
            (this.breathingGuide && this.breathingGuide.classList.contains('speaking')) ||
            (Date.now() - (this.lastSpeechEndTime || 0) < 500);

        if (isAgentSpeaking) return;
        // VAD debug logging disabled to reduce console spam
        // Uncomment if debugging speech detection: console.log('VAD:', prob.toFixed(2));

        if (prob > this.vadThreshold && !this.isUserSpeaking) {
            // Speech Start
            this.isUserSpeaking = true;
            this.handleSpeechStart();
        } else if (prob < 0.3 && this.isUserSpeaking) {
            // Speech End (with hysteresis)
            if (!this.silenceCounter) this.silenceCounter = 0;
            this.silenceCounter++;

            if (this.silenceCounter > 10) { // ~300ms silence
                this.isUserSpeaking = false;
                this.handleSpeechEnd();
                this.silenceCounter = 0;
            }
        } else {
            this.silenceCounter = 0;
        }
    }

    handleSpeechStart() {
        console.log('🗣️ Speech Detected');

        // Show visual feedback immediately
        if (!this.currentUserEntry) {
            this.currentUserEntry = this.addTranscriptEntry('user', 'Listening...', true);
        }

        // INTERRUPTION LOGIC
        if (this.isPlaying || this.audioQueue.length > 0) {
            this.stopCurrentAudio();
            // Send interrupt signal
            if (this.websocket?.readyState === WebSocket.OPEN) {
                this.websocket.send(JSON.stringify({ type: "interrupt" }));
                console.log('⛔ Sent INTERRUPT signal');
            }
        }
    }

    handleSpeechEnd() {
        console.log('🤫 Speech Ended');
    }

    updateVisualizer(level) {
        // Update breathing guide based on audio level
        const breathingGuide = document.getElementById('breathingGuide');
        if (!breathingGuide) return;

        // User speaking - react to voice volume
        if (level > 0.01 && !breathingGuide.classList.contains('speaking')) {
            const scale = 1 + (level * 1.2); // Increased sensitivity
            breathingGuide.style.transform = `scale(${scale})`;
            breathingGuide.style.transition = 'transform 0.1s ease-out';
        }
        // AI speaking - gentle breathing pulse
        else if (breathingGuide.classList.contains('speaking')) {
            // Gentle pulse animation handled by CSS, but we can adjust based on AI speech
            breathingGuide.style.transition = 'transform 4s ease-in-out';
        }
        // Idle - return to normal
        else {
            breathingGuide.style.transform = 'scale(1)';
            breathingGuide.style.transition = 'transform 0.5s ease-out';
        }
    }

    // ========================================================================
    // AUDIOWORKLET MESSAGE HANDLER
    // ========================================================================

    handleAudioWorkletMessage(message) {
        const { type, data } = message;

        switch (type) {
            case 'audioData':
                const float32Data = data;
                // console.log('Worklet data:', float32Data.length); // debug

                // 1. Send to VAD if available
                if (this.vadWorker && this.vadAvailable) {
                    this.vadWorker.postMessage({ type: 'process', audio: float32Data });
                }

                // 2. Buffer logic (Pre-roll)
                this.vadBuffer = this.vadBuffer || [];
                this.vadBuffer.push(float32Data);

                // Limit buffer size (keep last ~500ms of audio context)
                const MAX_BUFFER_CHUNKS = 20;
                if (this.vadBuffer.length > MAX_BUFFER_CHUNKS && !this.isUserSpeaking) {
                    this.vadBuffer.shift();
                }

                // 3. Determine if we should send audio
                // CRITICAL: Don't send audio while agent is speaking to prevent false interruptions
                // Use currentAudioSource as the source of truth, not just UI class
                // ALSO check grace period to bridge gaps between chunks
                const isAgentSpeaking = !!this.currentAudioSource ||
                    this.breathingGuide?.classList.contains('speaking') ||
                    (Date.now() - (this.lastSpeechEndTime || 0) < 500);

                // VAD GATING: Only send if agent is NOT speaking, AND (User IS speaking OR VAD is broken)
                // This prevents sending minutes of silence which times out the API
                const shouldSendAudio = !isAgentSpeaking && (this.isUserSpeaking || !this.vadAvailable);

                // 4. Send if speaking OR if VAD is unavailable (always-on fallback)
                if (shouldSendAudio && this.websocket?.readyState === WebSocket.OPEN) {
                    // Flush buffer
                    while (this.vadBuffer.length > 0) {
                        const chunk = this.vadBuffer.shift();

                        // Convert Float32 to Int16
                        const pcm16 = this.floatTo16BitPCM(chunk);
                        const base64Audio = this.arrayBufferToBase64(pcm16.buffer);

                        this.websocket.send(JSON.stringify({
                            realtimeInput: {
                                mediaChunks: [{
                                    mimeType: "audio/pcm;rate=16000",
                                    data: base64Audio
                                }]
                            }
                        }));
                    }
                }

                // Update visualizer (approximate using RMS of chunk)
                if (this.visualizer && float32Data.length > 0) {
                    let sum = 0;
                    for (let i = 0; i < float32Data.length; i += 10) sum += float32Data[i] * float32Data[i];
                    const rms = Math.sqrt(sum / (float32Data.length / 10));
                    this.updateVisualizer(rms * 5); // Scale up
                }
                break;

            // Old events from audio-processor are ignored as they are now driven by VAD worker
            case 'speechStart':
            case 'speechEnd':
            case 'audioLevel':
                break;
        }
    }

    // ========================================================================
    // THINKING STATE (Processing Visualization)
    // ========================================================================

    setThinkingState(isThinking) {
        this.isThinking = isThinking;

        if (isThinking) {
            // Add "processing" visual state
            this.breathingGuide.classList.remove('listening', 'speaking');
            this.breathingGuide.classList.add('thinking');
            this.updateBreathText('Processing...');
            if (this.buttonText) this.buttonText.textContent = 'Processing...';
            this.announceToScreenReader('Processing your message');

            // Change color to amber pulsing
            this.breathingGuide.style.setProperty('--thinking-color', '#FF9800');
        } else {
            this.breathingGuide.classList.remove('thinking');
            if (this.buttonText) this.buttonText.textContent = 'Listening...';
        }
    }

    // ========================================================================
    // VISUAL SYNC (Particles & Ambient Effects)
    // ========================================================================

    initVisualSync() {
        this.visualSyncCanvas = document.getElementById('visualSyncCanvas');
        if (!this.visualSyncCanvas) return;

        this.visualCtx = this.visualSyncCanvas.getContext('2d');
        this.particles = [];
        this.currentParticleEffect = null;

        // Set canvas size
        this.resizeVisualCanvas();
        window.addEventListener('resize', () => this.resizeVisualCanvas());
    }

    resizeVisualCanvas() {
        if (!this.visualSyncCanvas) return;
        this.visualSyncCanvas.width = window.innerWidth;
        this.visualSyncCanvas.height = window.innerHeight;
    }

    startVisualSync(effect) {
        if (!this.visualSyncCanvas) return;

        this.currentParticleEffect = effect || 'calm'; // Default to calm particles
        this.visualSyncCanvas.classList.add('active');
        this.particles = [];

        // Create initial particles based on effect
        let particleCount;
        if (effect === 'calm') {
            particleCount = 15; // Very few, slow-moving particles for idle state
        } else if (effect === 'waves') {
            particleCount = 20;
        } else if (effect === 'raindrops') {
            particleCount = 50;
        } else {
            particleCount = 30;
        }

        for (let i = 0; i < particleCount; i++) {
            this.particles.push(this.createParticle(this.currentParticleEffect));
        }

        this.animateParticles();
    }

    stopVisualSync() {
        this.currentParticleEffect = null;
        this.visualSyncCanvas?.classList.remove('active');
        this.particles = [];
    }

    createParticle(effect) {
        const canvas = this.visualSyncCanvas;

        switch (effect) {
            case 'raindrops':
                return {
                    x: Math.random() * canvas.width,
                    y: -10,
                    speed: 2 + Math.random() * 3,
                    size: 1 + Math.random() * 2,
                    opacity: 0.3 + Math.random() * 0.4
                };
            case 'waves':
                return {
                    x: Math.random() * canvas.width,
                    y: canvas.height * 0.7 + Math.random() * 50,
                    amplitude: 10 + Math.random() * 20,
                    frequency: 0.01 + Math.random() * 0.02,
                    phase: Math.random() * Math.PI * 2,
                    opacity: 0.2 + Math.random() * 0.3
                };
            case 'leaves':
                return {
                    x: Math.random() * canvas.width,
                    y: -20,
                    speedX: -1 + Math.random() * 2,
                    speedY: 0.5 + Math.random() * 1.5,
                    rotation: Math.random() * Math.PI * 2,
                    rotationSpeed: -0.05 + Math.random() * 0.1,
                    size: 8 + Math.random() * 12,
                    opacity: 0.4 + Math.random() * 0.3
                };
            default:
                return { x: 0, y: 0, opacity: 0 };
        }
    }

    animateParticles() {
        if (!this.currentParticleEffect || !this.visualCtx) return;

        const ctx = this.visualCtx;
        const canvas = this.visualSyncCanvas;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Get color based on ambient sound
        let color = { r: 167, g: 139, b: 250 }; // Default purple
        if (this.ambientSound === 'rain') color = { r: 96, g: 165, b: 250 };
        if (this.ambientSound === 'ocean') color = { r: 34, g: 211, b: 209 };
        if (this.ambientSound === 'forest') color = { r: 74, g: 222, b: 128 };

        this.particles.forEach((p, i) => {
            switch (this.currentParticleEffect) {
                case 'raindrops':
                    ctx.beginPath();
                    ctx.fillStyle = `rgba(${color.r}, ${color.g}, ${color.b}, ${p.opacity})`;
                    ctx.ellipse(p.x, p.y, p.size / 2, p.size * 2, 0, 0, Math.PI * 2);
                    ctx.fill();

                    p.y += p.speed;
                    if (p.y > canvas.height) {
                        this.particles[i] = this.createParticle('raindrops');
                    }
                    break;

                case 'waves':
                    const waveY = p.y + Math.sin(Date.now() * p.frequency + p.phase) * p.amplitude;
                    ctx.beginPath();
                    ctx.fillStyle = `rgba(${color.r}, ${color.g}, ${color.b}, ${p.opacity})`;
                    ctx.arc(p.x, waveY, 3, 0, Math.PI * 2);
                    ctx.fill();

                    p.x += 0.5;
                    if (p.x > canvas.width) p.x = 0;
                    break;

                case 'leaves':
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.rotate(p.rotation);
                    ctx.fillStyle = `rgba(${color.r}, ${color.g}, ${color.b}, ${p.opacity})`;
                    ctx.beginPath();
                    ctx.ellipse(0, 0, p.size / 2, p.size / 4, 0, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();

                    p.x += p.speedX;
                    p.y += p.speedY;
                    p.rotation += p.rotationSpeed;

                    if (p.y > canvas.height || p.x < -20 || p.x > canvas.width + 20) {
                        this.particles[i] = this.createParticle('leaves');
                    }
                    break;
            }
        });

        if (this.currentParticleEffect) {
            requestAnimationFrame(() => this.animateParticles());
        }
    }

    // Apply visual sync based on ambient sound
    applyAmbientVisualSync(sound) {
        // Update zen mode colors
        const zenOverlay = document.getElementById('zenModeOverlay');
        if (zenOverlay) {
            zenOverlay.classList.remove('ambient-rain', 'ambient-ocean', 'ambient-forest');
            if (sound !== 'none') {
                zenOverlay.classList.add(`ambient-${sound}`);
            }
        }

        // Start particle effects
        const effectMap = {
            rain: 'raindrops',
            ocean: 'waves',
            forest: 'leaves'
        };

        if (effectMap[sound] && this.isZenMode) {
            this.startVisualSync(effectMap[sound]);
        } else {
            this.stopVisualSync();
        }
    }

    // ========================================================================
    // KEYWORD-TRIGGERED AMBIENT SOUNDS
    // ========================================================================

    analyzeKeywordsForAmbient(userText) {
        const text = userText.toLowerCase();

        // Check for environmental keywords
        if (text.includes('forest') || text.includes('trees') || text.includes('nature') || text.includes('birds')) {
            if (this.ambientSound !== 'forest') {
                this.setAmbientSound('forest');
                this.showToast('🌲 Forest sounds activated');
                console.log('🌲 Auto-switched to forest sounds');
            }
        }
        else if (text.includes('water') || text.includes('ocean') || text.includes('waves') || text.includes('sea') || text.includes('drowning')) {
            if (this.ambientSound !== 'ocean') {
                this.setAmbientSound('ocean');
                this.showToast('🌊 Ocean sounds activated');
                console.log('🌊 Auto-switched to ocean sounds');
            }
        }
        else if (text.includes('rain') || text.includes('storm') || text.includes('thunder')) {
            if (this.ambientSound !== 'rain') {
                this.setAmbientSound('rain');
                this.showToast('🌧️ Rain sounds activated');
                console.log('🌧️ Auto-switched to rain sounds');
            }
        }
        else if (text.includes('too loud') || text.includes('quiet') || text.includes('silence')) {
            if (this.ambientSound !== 'none') {
                this.setAmbientSound('none');
                this.showToast('🔇 Ambient sounds paused');
                console.log('🔇 Auto-disabled ambient sounds');
            }
        }
    }

    // ========================================================================
    // ADAPTIVE BREATH RATE (Pacing & Leading / Entrainment)
    // ========================================================================

    startBreathTapping() {
        // Clear any previous taps
        this.breathTaps = [];
        this.breathEntrainment = true;

        this.showToast('👆 Tap the screen with your breath for 5 seconds');
        this.announceToScreenReader('Tap the screen with each breath for 5 seconds');

        const tapHandler = () => {
            const now = Date.now();
            this.breathTaps.push(now);

            // Visual feedback
            this.breathingGuide.style.transform = 'scale(1.2)';
            setTimeout(() => {
                this.breathingGuide.style.transform = 'scale(1)';
            }, 200);
        };

        document.addEventListener('click', tapHandler);

        // After 5 seconds, calculate rate and start entrainment
        setTimeout(() => {
            document.removeEventListener('click', tapHandler);
            this.calculateBreathRate();
            this.startEntrainedBreathing();
        }, 5000);
    }

    calculateBreathRate() {
        if (this.breathTaps.length < 3) {
            console.log('⚠️ Not enough breath taps, using default rate');
            this.userBreathRate = this.targetBreathRate;
            return;
        }

        // Calculate average time between taps (in seconds)
        let totalTime = 0;
        for (let i = 1; i < this.breathTaps.length; i++) {
            totalTime += (this.breathTaps[i] - this.breathTaps[i - 1]);
        }
        const avgBreathTime = totalTime / (this.breathTaps.length - 1) / 1000;

        this.userBreathRate = avgBreathTime;
        console.log(`💨 Detected breath rate: ${this.userBreathRate.toFixed(2)}s per breath`);
        this.showToast(`Your breath: ${this.userBreathRate.toFixed(1)}s → Target: ${this.targetBreathRate}s`);
    }

    startEntrainedBreathing() {
        if (!this.userBreathRate) return;

        const startRate = this.userBreathRate;
        const targetRate = this.targetBreathRate;
        const duration = 60000; // 60 seconds to reach target
        const startTime = Date.now();

        const updateRate = () => {
            if (!this.breathEntrainment || !this.isConnected) return;

            const elapsed = Date.now() - startTime;
            const progress = Math.min(elapsed / duration, 1);

            // Gradually transition from user rate to target rate
            const currentRate = startRate + (targetRate - startRate) * progress;

            // Update breathing animation with current rate
            // Scale the 4-7-8 pattern proportionally
            const scaleFactor = currentRate / this.targetBreathRate;
            const inhale = 4000 * scaleFactor;
            const hold = 7000 * scaleFactor;
            const exhale = 8000 * scaleFactor;

            console.log(`🫁 Breath entrainment: ${currentRate.toFixed(2)}s (${(progress * 100).toFixed(0)}%)`);

            if (progress < 1) {
                setTimeout(updateRate, 5000); // Update every 5 seconds
            } else {
                this.breathEntrainment = false;
                this.showToast('✅ Breath synchronized to 4-7-8 pattern');
                console.log('✅ Breath entrainment complete');
            }
        };

        updateRate();
    }

    // ========================================================================
    // SOMATIC SCRIPTS MANAGEMENT
    // ========================================================================
    // ========================================================================
    // LOAD SOMATIC SCRIPTS - THERAPEUTIC CONTENT LIBRARY
    // ========================================================================
    // This loads the somatic-scripts.json file which contains all the
    // therapeutic exercises and their emotion triggers.
    //
    // 📝 HOW IT WORKS:
    // 1. User says "I'm so stressed"
    // 2. getScriptForEmotion() searches for matching "emotion_triggers"
    // 3. Finds script with trigger "stress" or "stressed"
    // 4. Loads that script's content and instructions
    // 5. AI paraphrases the script naturally based on system prompt
    //
    // 📝 TO CUSTOMIZE:
    // Edit public/somatic-scripts.json to add new scripts or modify existing ones.
    // See CUSTOMIZATION_GUIDE.md for examples.
    // ========================================================================

    async loadSomaticScripts() {
        try {
            const response = await fetch('/somatic-scripts.json');
            this.somaticScripts = await response.json();
            console.log('📜 Somatic scripts loaded: v' + this.somaticScripts.version);
            console.log('   Available scripts:', this.somaticScripts.scripts.map(s => s.id).join(', '));
        } catch (error) {
            console.warn('Could not load somatic scripts:', error);
            // Fallback to empty structure
            this.somaticScripts = {
                version: '0.0',
                default_script_id: 'DEFAULT',
                scripts: []
            };
        }
    }

    // ========================================================================
    // GET SCRIPT FOR EMOTION - INTELLIGENT SCRIPT MATCHING
    // ========================================================================
    // Searches the loaded scripts for one that matches the detected emotion.
    //
    // 📝 MATCHING LOGIC:
    // - Takes the user's emotional state (e.g., "panic", "stress", "angry")
    // - Searches each script's "emotion_triggers" array
    // - Returns the first matching script
    // - Falls back to default_script_id if no match found
    //
    // 📝 EXAMPLES:
    // User says: "I'm panicking" → Returns PANIC_RESET_DIRECTIVE script
    // User says: "I feel numb" → Returns DISSOCIATION_ANCHOR script
    // User says: "I'm mad" → Returns ANGER_RELEASE script
    // ========================================================================

    getScriptForEmotion(detectedEmotion) {
        if (!this.somaticScripts || !this.somaticScripts.scripts || this.somaticScripts.scripts.length === 0) {
            console.warn('⚠️ No somatic scripts loaded, using fallback');
            return {
                id: 'FALLBACK',
                ai_prompt_instructions: "You are a somatic voice agent. Provide a 30-second breathing exercise focused on grounding the body.",
                script_content: ["Breathe in deeply. Breathe out slowly. Feel your feet on the ground. Find the rhythm of your body."],
                breathing_pattern: '4-7-8',
                suggested_ambient: 'none',
                duration_seconds: 30
            };
        }

        const emotion = (detectedEmotion || 'default').toLowerCase();
        console.log('🔍 Searching for script matching emotion:', emotion);

        // Find a script that matches any of the detected emotion triggers
        const matchingScript = this.somaticScripts.scripts.find(script =>
            script.emotion_triggers.some(trigger =>
                emotion.includes(trigger.toLowerCase()) || trigger.toLowerCase().includes(emotion)
            )
        );

        // Fallback to the default script
        const script = matchingScript ||
            this.somaticScripts.scripts.find(s => s.id === this.somaticScripts.default_script_id) ||
            this.somaticScripts.scripts[0];

        if (script) {
            console.log('✅ Selected script:', script.id);
            console.log('   Triggers:', script.emotion_triggers.join(', '));
            console.log('   Duration:', script.duration_seconds + 's');
        }

        return script;
    }

    // ========================================================================
    // KEYBOARD HINTS & TOOLTIPS
    // ========================================================================

    // Show floating keyboard shortcut hint
    showKeyboardHint() {
        // Only show on desktop (has keyboard)
        if (window.innerWidth < 768 || 'ontouchstart' in window) return;

        const hasSeenHint = localStorage.getItem('soma-keyboard-hint-shown');
        if (hasSeenHint) return;

        // Create floating hint
        const hint = document.createElement('div');
        hint.className = 'keyboard-hint-float';
        hint.innerHTML = `
            <span class="hint-icon">⌨️</span>
            <span class="hint-text">Press <kbd>?</kbd> for shortcuts</span>
            <button class="hint-close" aria-label="Dismiss">×</button>
        `;
        document.body.appendChild(hint);

        // Show with animation
        requestAnimationFrame(() => {
            hint.classList.add('show');
        });

        // Close button
        hint.querySelector('.hint-close')?.addEventListener('click', () => {
            hint.classList.remove('show');
            setTimeout(() => hint.remove(), 300);
            localStorage.setItem('soma-keyboard-hint-shown', 'true');
        });

        // Click to show shortcuts
        hint.querySelector('.hint-text')?.addEventListener('click', () => {
            this.showKeyboardShortcuts();
            hint.classList.remove('show');
            setTimeout(() => hint.remove(), 300);
            localStorage.setItem('soma-keyboard-hint-shown', 'true');
        });

        // Auto-hide after 10 seconds
        setTimeout(() => {
            if (hint.parentNode) {
                hint.classList.remove('show');
                setTimeout(() => hint.remove(), 300);
                localStorage.setItem('soma-keyboard-hint-shown', 'true');
            }
        }, 10000);
    }

    // ========================================================================
    // NON-CHATBOT REMINDER TOOLTIP
    // ========================================================================

    showNonChatbotReminder() {
        // Check localStorage for first-visit flag (persists across sessions)
        const hasSeenReminder = localStorage.getItem('soma-reminder-shown');

        if (!hasSeenReminder) {
            // Show tooltip after 2s for first-time users only
            setTimeout(() => {
                const tooltip = document.getElementById('nonChatbotTooltip');
                if (tooltip) {
                    tooltip.classList.add('show');
                    localStorage.setItem('soma-reminder-shown', 'true');
                    console.log('💡 First-visit reminder shown');
                }
            }, 2000);

            // Auto-hide after 8 seconds
            setTimeout(() => {
                const tooltip = document.getElementById('nonChatbotTooltip');
                if (tooltip) {
                    tooltip.classList.remove('show');
                }
            }, 10000);
        }

        // Dismiss button handler
        const dismissBtn = document.getElementById('tooltipDismiss');
        if (dismissBtn) {
            dismissBtn.addEventListener('click', () => {
                document.getElementById('nonChatbotTooltip')?.classList.remove('show');
                localStorage.setItem('soma-reminder-shown', 'true');
            });
        }
    }

    // ========================================================================
    // MOBILE TOUCH OPTIMIZATIONS
    // ========================================================================

    initMobileTouch() {
        if (!('ontouchstart' in window)) return;

        const zenOverlay = document.getElementById('zenModeOverlay');
        if (!zenOverlay) return;

        let touchStartX = 0;
        let touchStartY = 0;

        // Tap to reveal controls
        zenOverlay.addEventListener('click', (e) => {
            if (e.target === zenOverlay || e.target.closest('.zen-breathing-circle')) {
                zenOverlay.classList.toggle('show-controls');

                // Show mobile hint first time
                const hint = document.getElementById('mobileTouchHint');
                if (hint && !sessionStorage.getItem('zen-hint-shown')) {
                    hint.classList.add('show');
                    sessionStorage.setItem('zen-hint-shown', 'true');
                    setTimeout(() => hint.classList.remove('show'), 4000);
                }
            }
        });

        // Swipe to change soundscapes
        zenOverlay.addEventListener('touchstart', (e) => {
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
        });

        zenOverlay.addEventListener('touchend', (e) => {
            const touchEndX = e.changedTouches[0].clientX;
            const touchEndY = e.changedTouches[0].clientY;

            const deltaX = touchEndX - touchStartX;
            const deltaY = touchEndY - touchStartY;

            // Only trigger swipe if horizontal movement is significant
            if (Math.abs(deltaX) > 50 && Math.abs(deltaX) > Math.abs(deltaY)) {
                const sounds = ['none', 'rain', 'ocean', 'forest'];
                const currentIndex = sounds.indexOf(this.ambientSound);

                if (deltaX > 0) {
                    // Swipe right - next sound
                    const nextIndex = (currentIndex + 1) % sounds.length;
                    this.setAmbientSound(sounds[nextIndex]);
                } else {
                    // Swipe left - previous sound
                    const prevIndex = (currentIndex - 1 + sounds.length) % sounds.length;
                    this.setAmbientSound(sounds[prevIndex]);
                }

                this.showToast(`🔊 ${this.ambientSound === 'none' ? 'No ambient' : this.ambientSound}`);
            }
        });
    }

    // ========================================================================
    // PAUSE/RESUME FUNCTIONALITY
    // ========================================================================

    togglePauseResume() {
        if (!this.isConnected) return;

        this.isPaused = !this.isPaused;
        const btn = document.getElementById('menuPauseResume');

        if (this.isPaused) {
            // Pause session
            this.pausedAt = Date.now();

            // Stop audio playback
            this.stopCurrentAudio();

            // Update UI
            if (btn) {
                btn.querySelector('span').textContent = 'Resume Session';
                btn.querySelector('svg').innerHTML = '<polygon points="5 3 19 12 5 21 5 3"></polygon>';
            }

            this.showToast('⏸️ Session paused');
            this.setStatus('paused', 'Paused');
        } else {
            // Resume session
            if (this.pausedAt) {
                this.pausedDuration += Date.now() - this.pausedAt;
                this.pausedAt = null;
            }

            // Update UI
            if (btn) {
                btn.querySelector('span').textContent = 'Pause Session';
                btn.querySelector('svg').innerHTML = '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>';
            }

            this.showToast('▶️ Session resumed');
            this.setStatus('connected', 'Listening');
        }
    }

    // ========================================================================
    // EXPORT SESSION DATA
    // ========================================================================

    exportSession() {
        const transcript = document.getElementById('transcript');
        if (!transcript) return;

        const entries = transcript.querySelectorAll('.transcript-entry');
        const messages = [];

        entries.forEach(entry => {
            const role = entry.classList.contains('agent') ? 'Agent' : 'You';
            const text = entry.querySelector('.entry-text')?.textContent || '';
            const time = entry.querySelector('.entry-time')?.textContent || '';
            messages.push({ role, text, time });
        });

        const sessionData = {
            date: new Date().toISOString(),
            duration: this.sessionStartTime ? this.formatTime(Date.now() - this.sessionStartTime - this.pausedDuration) : '00:00',
            style: this.config.style,
            voice: this.config.voice,
            messages: messages,
            rating: this.lastRating || null
        };

        // Create downloadable JSON
        const blob = new Blob([JSON.stringify(sessionData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `soma-session-${new Date().toISOString().split('T')[0]}.json`;
        a.click();
        URL.revokeObjectURL(url);

        this.showToast('📥 Session exported');
    }

    // ========================================================================
    // STYLE SWITCHER (DURING SESSION)
    // ========================================================================

    async switchStyle(newStyle) {
        if (!this.isConnected) return;

        this.config.style = newStyle;

        // Use locally cached system prompt (no fetch needed)
        if (this.systemPrompts[newStyle]) {
            this.systemPrompt = this.systemPrompts[newStyle];
            this.showToast(`Switched to ${newStyle} style`);
        } else {
            console.warn(`Style '${newStyle}' not found in cached prompts`);
        }

        // Update style buttons in settings
        document.querySelectorAll('.style-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.style === newStyle);
        });
    }

    // ========================================================================
    // ACCESSIBILITY UI SYNC
    // ========================================================================

    syncAccessibilityUI() {
        // Theme buttons
        document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.theme === this.settings.theme);
        });

        // Font size buttons
        document.querySelectorAll('.font-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.size === this.settings.fontSize);
        });

        // Toggles
        const highContrastToggle = document.getElementById('highContrastToggle');
        if (highContrastToggle) highContrastToggle.checked = this.settings.highContrast;

        const motionToggle = document.getElementById('reduceMotionToggle');
        if (motionToggle) motionToggle.checked = this.settings.reduceMotion;

        const notifToggle = document.getElementById('notificationsToggle');
        if (notifToggle) notifToggle.checked = this.settings.notifications;

        // Ambient volume
        const ambientVolume = document.getElementById('ambientVolume');
        if (ambientVolume) ambientVolume.value = this.settings.ambientVolume;
    }

    // ========================================================================
    // SESSION NOTIFICATIONS
    // ========================================================================

    sendSessionNotification(title, body) {
        if (!this.settings.notifications) return;
        if (!('Notification' in window)) return;
        if (Notification.permission !== 'granted') return;

        new Notification(title, {
            body: body,
            icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🌿</text></svg>',
            badge: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🌿</text></svg>'
        });
    }

    // ========================================================================
    // SESSION TIMER WITH NOTIFICATIONS
    // ========================================================================

    startSessionTimer() {
        this.sessionStartTime = Date.now();
        this.pausedDuration = 0;
        this.isPaused = false;

        // Initialize check-in timer tracking
        this.lastActivityTime = Date.now();
        this.checkInCount = 0;
        const CHECK_IN_INTERVAL = 15000; // 15 seconds of silence before check-in
        const MAX_CHECK_INS = 3; // Maximum check-ins before stopping

        if (this.sessionTimerInterval) {
            clearInterval(this.sessionTimerInterval);
        }

        // Show timer element
        const sessionTimerEl = document.getElementById('sessionTimer');
        if (sessionTimerEl) {
            sessionTimerEl.style.display = 'flex';
            sessionTimerEl.classList.add('active');
        }

        const notifiedMilestones = new Set();

        this.sessionTimerInterval = setInterval(() => {
            if (this.isPaused) return;

            const elapsed = Date.now() - this.sessionStartTime - this.pausedDuration;
            const minutes = Math.floor(elapsed / 60000);

            // Update timer display
            const timerEl = document.getElementById('sessionTime');
            if (timerEl) {
                timerEl.textContent = this.formatTime(elapsed);
            }

            // Check-in logic: if agent isn't speaking and user has been silent
            const silenceDuration = Date.now() - this.lastActivityTime;
            const isAgentSpeaking = this.breathingGuide?.classList.contains('speaking');

            if (!isAgentSpeaking &&
                silenceDuration > CHECK_IN_INTERVAL &&
                this.checkInCount < MAX_CHECK_INS &&
                this.isConnected) {

                this.checkInCount++;
                this.lastActivityTime = Date.now(); // Reset timer
                this.sendCheckInPrompt();
                console.log(`🔔 Check-in #${this.checkInCount} triggered after ${(silenceDuration / 1000).toFixed(0)}s of silence`);
            }

            // Send notifications at milestones
            if (this.settings.notifications) {
                if (minutes === 5 && !notifiedMilestones.has(5)) {
                    this.sendSessionNotification('Soma', '5 minutes of calm achieved 🌿');
                    notifiedMilestones.add(5);
                } else if (minutes === 10 && !notifiedMilestones.has(10)) {
                    this.sendSessionNotification('Soma', '10 minutes! Your body thanks you 🙏');
                    notifiedMilestones.add(10);
                } else if (minutes === 15 && !notifiedMilestones.has(15)) {
                    this.sendSessionNotification('Soma', 'Amazing! 15 minutes of regulation ✨');
                    notifiedMilestones.add(15);
                }
            }
        }, 1000);
    }

    // Send a gentle check-in prompt to Gemini
    sendCheckInPrompt() {
        if (this.websocket?.readyState !== WebSocket.OPEN) return;

        const checkInPrompts = [
            "The user has been quiet for a while. Gently check in with them - ask how their body is feeling now, using a soft, non-intrusive tone.",
            "The user seems settled. Offer a brief grounding cue or ask if they'd like to continue breathing together.",
            "Check in softly with the user. They may be resting in the quiet. Invite them to share how they're feeling or simply continue breathing."
        ];

        const prompt = checkInPrompts[Math.min(this.checkInCount - 1, checkInPrompts.length - 1)];

        // Send as a client text message
        this.websocket.send(JSON.stringify({
            clientContent: {
                turns: [{
                    role: "user",
                    parts: [{ text: `[SYSTEM: ${prompt}]` }]
                }],
                turnComplete: true
            }
        }));

        console.log('📤 Sent check-in prompt to agent');
    }

    // Reset activity timer (call this when user speaks or agent responds)
    resetActivityTimer() {
        this.lastActivityTime = Date.now();
    }

    // ========================================================================
    // UPDATE SESSION UI VISIBILITY
    // ========================================================================

    updateSessionUI(isActive) {
        const pauseBtn = document.getElementById('menuPauseResume');
        const exportBtn = document.getElementById('menuExportSession');
        const divider = document.getElementById('sessionDivider');
        const styleSwitcher = document.getElementById('quickStyleSwitcher');

        if (pauseBtn) pauseBtn.style.display = isActive ? 'flex' : 'none';
        if (exportBtn) exportBtn.style.display = isActive ? 'flex' : 'none';
        if (divider) divider.style.display = isActive ? 'block' : 'none';
        if (styleSwitcher) styleSwitcher.style.display = isActive ? 'flex' : 'none';
    }
}

// ============================================================================
// INITIALIZE ON DOM READY
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
    try {
        // Initialize the agent
        window.somaApp = new SomaticVoiceAgent();

        // Log success
        console.log('🌿 Somatic Voice Agent Initialized');

        // Check for keyboard shortcuts support
        if (window.matchMedia('(min-width: 768px)').matches) {
            console.log('⌨️ Keyboard shortcuts enabled. Press ? for help.');
        }
    } catch (error) {
        console.error('❌ Failed to initialize SomaticVoiceAgent:', error);

        // Show fallback error UI
        const main = document.querySelector('main');
        if (main) {
            const errorDiv = document.createElement('div');
            errorDiv.style.padding = '20px';
            errorDiv.style.textAlign = 'center';
            errorDiv.style.color = 'red';
            errorDiv.innerHTML = `<h3>Application Error</h3><p>${error.message}</p>`;
            main.prepend(errorDiv);
        }
    } finally {
        // Ensure loading overlay is removed even on error
        const loader = document.getElementById('loadingOverlay'); // Assuming ID based on styles
        if (loader) {
            loader.style.opacity = '0';
            setTimeout(() => loader.remove(), 500);
        }
    }
});
