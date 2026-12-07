// /kur sayfasi: girissiz kurulum rehberi (sifre ya da anahtar yok; QR yalnizca site adresi).
import { captureInstallPrompt, installGuide } from './install.js';

captureInstallPrompt();
installGuide(document.getElementById('kur-box'));
