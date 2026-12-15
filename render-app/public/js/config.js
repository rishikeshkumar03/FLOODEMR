/**
 * FloodGuard Relief Network — Application Constants
 */
(function (global) {
  'use strict';

  const APP_CONSTANTS = {
    DEFAULT_COORDS: { lat: 12.9716, lng: 77.5946 },
    POLL_INTERVAL_MS: 4000,
    // Replace +91XXXXXXXXXX with your local NGO / rescue control room mobile number for offline SMS fallback
    SMS_FALLBACK_NUMBER: '+91XXXXXXXXXX',
    HELPLINES: [
      { key: 'helplineNational', number: '112' },
      { key: 'helplineNDRF', number: '011-24363260' },
      { key: 'helplineAmbulance', number: '108' },
      { key: 'helplineDisaster', number: '1077' },
      { key: 'helplinePolice', number: '100' },
      { key: 'helplineFire', number: '101' }
    ],
    VERIFIED_NGOS: [
      'Rapid Relief Foundation',
      'Indian Red Cross Society — Flood Unit',
      'National Disaster Volunteer Corps',
      'Regional Community Aid Network',
      'Humanitarian Medical Response Team'
    ]
  };

  global.FloodConfig = {
    APP_CONSTANTS
  };
})(window);
