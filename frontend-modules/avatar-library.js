(function (window) {
  'use strict';

  const avatars = [
    { id: 'avatar-aria', name: 'Aria Bennett', style: 'Confident · composed', presentation: 'Feminine', languages: ['English', 'Indonesian'], provider: 'Sample catalog', status: 'preview-only', initials: 'AB', tone: 'violet' },
    { id: 'avatar-marcus', name: 'Marcus Reed', style: 'Analytical · measured', presentation: 'Masculine', languages: ['English', 'Indonesian'], provider: 'Sample catalog', status: 'preview-only', initials: 'MR', tone: 'blue' },
    { id: 'avatar-samira', name: 'Samira Khan', style: 'Expressive · articulate', presentation: 'Feminine', languages: ['English'], provider: 'Sample catalog', status: 'preview-only', initials: 'SK', tone: 'rose' },
    { id: 'avatar-jonas', name: 'Jonas Meyer', style: 'Calm · authoritative', presentation: 'Masculine', languages: ['English', 'German'], provider: 'Sample catalog', status: 'preview-only', initials: 'JM', tone: 'teal' },
    { id: 'avatar-nadia', name: 'Nadia Putri', style: 'Warm · persuasive', presentation: 'Feminine', languages: ['Indonesian', 'English'], provider: 'Sample catalog', status: 'preview-only', initials: 'NP', tone: 'amber' },
    { id: 'avatar-dimas', name: 'Dimas Pratama', style: 'Direct · thoughtful', presentation: 'Masculine', languages: ['Indonesian', 'English'], provider: 'Sample catalog', status: 'preview-only', initials: 'DP', tone: 'slate' }
  ];

  const voices = [
    { id: 'voice-nadia-id', name: 'Nadia', locale: 'id-ID', language: 'Indonesian', style: 'Warm and clear', provider: 'Sample profile' },
    { id: 'voice-arya-id', name: 'Arya', locale: 'id-ID', language: 'Indonesian', style: 'Measured and confident', provider: 'Sample profile' },
    { id: 'voice-moderator-id', name: 'Moderator Neutral', locale: 'id-ID', language: 'Indonesian', style: 'Neutral broadcast', provider: 'Sample profile' },
    { id: 'voice-claire-en', name: 'Claire', locale: 'en-US', language: 'English', style: 'Clear and composed', provider: 'Sample profile' },
    { id: 'voice-james-en', name: 'James', locale: 'en-US', language: 'English', style: 'Low and articulate', provider: 'Sample profile' },
    { id: 'voice-moderator-en', name: 'Moderator English', locale: 'en-US', language: 'English', style: 'Neutral broadcast', provider: 'Sample profile' }
  ];

  window.ADAVideoStudioLibrary = Object.freeze({
    avatars: Object.freeze(avatars.map(function (item) { return Object.freeze(item); })),
    voices: Object.freeze(voices.map(function (item) { return Object.freeze(item); })),
    getAvatar: function (id) { return avatars.find(function (item) { return item.id === id; }) || null; },
    getVoice: function (id) { return voices.find(function (item) { return item.id === id; }) || null; }
  });
})(window);
