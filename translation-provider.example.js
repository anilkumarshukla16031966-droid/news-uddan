'use strict';

// Nonfunctional adapter template. Select a provider, implement its API contract,
// and keep credentials in Render Environment only. No translation API is called by this file.
module.exports = {
  ready: false,
  async translate({ sourceLanguage, targetLanguage }) {
    throw new Error(`Translation adapter is not configured (${sourceLanguage} -> ${targetLanguage}).`);
  },
};
