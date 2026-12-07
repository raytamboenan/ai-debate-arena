(function (window) {
  'use strict';

  const sampleAvatar = {
    provider: 'Illustrative sample catalog',
    status: 'preview-only',
    commercialUseApproved: false,
    previewImageUrl: null,
    supportedAspectRatios: ['16:9'],
    maxClipDurationSeconds: 0
  };

  const avatars = [
    Object.assign({}, sampleAvatar, { id: 'avatar-aria', name: 'Aria Bennett', style: 'Confident · composed', presentation: 'Feminine', languages: ['English', 'Indonesian'], initials: 'AB', tone: 'violet' }),
    Object.assign({}, sampleAvatar, { id: 'avatar-marcus', name: 'Marcus Reed', style: 'Analytical · measured', presentation: 'Masculine', languages: ['English', 'Indonesian'], initials: 'MR', tone: 'blue' }),
    Object.assign({}, sampleAvatar, { id: 'avatar-samira', name: 'Samira Khan', style: 'Expressive · articulate', presentation: 'Feminine', languages: ['English'], initials: 'SK', tone: 'rose' }),
    Object.assign({}, sampleAvatar, { id: 'avatar-jonas', name: 'Jonas Meyer', style: 'Calm · authoritative', presentation: 'Masculine', languages: ['English', 'German'], initials: 'JM', tone: 'teal' }),
    Object.assign({}, sampleAvatar, { id: 'avatar-nadia', name: 'Nadia Putri', style: 'Warm · persuasive', presentation: 'Feminine', languages: ['Indonesian', 'English'], initials: 'NP', tone: 'amber' }),
    Object.assign({}, sampleAvatar, { id: 'avatar-dimas', name: 'Dimas Pratama', style: 'Direct · thoughtful', presentation: 'Masculine', languages: ['Indonesian', 'English'], initials: 'DP', tone: 'slate' })
  ];

  const voices = [
    { id: 'voice-nadia-id', name: 'Nadia', locale: 'id-ID', language: 'Indonesian', style: 'Warm and clear', provider: 'Sample profile', roles: ['team'], status: 'preview-only', commercialUseApproved: false, previewText: 'Selamat datang di AI Debate Arena. Mari kita mulai pertukaran argumen.', defaultSpeakingRate: 1 },
    { id: 'voice-arya-id', name: 'Arya', locale: 'id-ID', language: 'Indonesian', style: 'Measured and confident', provider: 'Sample profile', roles: ['team'], status: 'preview-only', commercialUseApproved: false, previewText: 'Setiap argumen perlu diuji dengan alasan dan bukti yang jelas.', defaultSpeakingRate: 1 },
    { id: 'voice-moderator-id', name: 'Moderator Neutral', locale: 'id-ID', language: 'Indonesian', style: 'Neutral broadcast', provider: 'Sample profile', roles: ['moderator'], status: 'preview-only', commercialUseApproved: false, previewText: 'Selamat datang. Hari ini kita akan mempertemukan dua posisi dalam satu mosi debat.', defaultSpeakingRate: 1 },
    { id: 'voice-claire-en', name: 'Claire', locale: 'en-US', language: 'English', style: 'Clear and composed', provider: 'Sample profile', roles: ['team'], status: 'preview-only', commercialUseApproved: false, previewText: 'Welcome to AI Debate Arena. Let us begin with the opening case.', defaultSpeakingRate: 1 },
    { id: 'voice-james-en', name: 'James', locale: 'en-US', language: 'English', style: 'Low and articulate', provider: 'Sample profile', roles: ['team'], status: 'preview-only', commercialUseApproved: false, previewText: 'Every claim should be tested against evidence and careful reasoning.', defaultSpeakingRate: 1 },
    { id: 'voice-moderator-en', name: 'Moderator English', locale: 'en-US', language: 'English', style: 'Neutral broadcast', provider: 'Sample profile', roles: ['moderator'], status: 'preview-only', commercialUseApproved: false, previewText: 'Welcome. Today, two positions meet in a structured and balanced debate.', defaultSpeakingRate: 1 }
  ];

  window.ADAVideoStudioLibrary = Object.freeze({
    avatars: Object.freeze(avatars.map(function (item) { return Object.freeze(item); })),
    voices: Object.freeze(voices.map(function (item) { return Object.freeze(item); })),
    getAvatar: function (id) { return avatars.find(function (item) { return item.id === id; }) || null; },
    getVoice: function (id) { return voices.find(function (item) { return item.id === id; }) || null; }
  });
})(window);
