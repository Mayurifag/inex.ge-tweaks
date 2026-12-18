import { updateAddressPage } from './addressPage.js';
import { applyDarkTheme } from './darkTheme.js';
import { applyDeclarationHelper, updateDeclarationHelper } from './declarationHelper.js';
import { applyEnglishLanguage, redirectToEnglish } from './englishLanguage.js';
import { applyEnhancedParcels, updateEnhancedParcels } from './enhancedParcels.js';

applyDarkTheme();
applyEnglishLanguage();
applyEnhancedParcels();
applyDeclarationHelper();

function updateRoute() {
  redirectToEnglish();
  updateAddressPage();
  updateEnhancedParcels();
  updateDeclarationHelper();
}

navigation.addEventListener('currententrychange', updateRoute);
updateRoute();
if (!document.body) document.addEventListener('DOMContentLoaded', updateRoute, { once: true });
