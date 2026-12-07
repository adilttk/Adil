// Sesli okuma insan gibi: yol, dosya adi, komut, kimlik, adres, karma okunmaz; izinlerde tek kisa dogal soru.
// Tum ornekler uydurmadir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { forVoice, approvalQuestion, approvalsSpeech, placeOf } from '../brain/sesli.mjs';

const words = (s) => s.split(/\s+/).filter(Boolean).length;

test('forVoice: yol, dosya adi, adres, surum kimligi, karma, bayrak okunmaz', () => {
  assert.equal(forVoice('Dosyayı C:\\Isler\\nerv\\web\\src\\app.js içinde değiştirdim, testler geçti.'), 'Dosyayı içinde değiştirdim, testler geçti.');
  assert.equal(forVoice('Sürüm 66666666-7777-8888-9999-000000000000 yayında, commit fd251e5332fdb821edc123a1d406ea35347676b0.'), 'Sürüm yayında, commit.');
  assert.equal(forVoice('Bunu npm test --watch ile denedim.'), 'Bunu npm test ile denedim.');
  assert.equal(forVoice('Ayrıntı https://ornek.test/a?b=1 adresinde.'), 'Ayrıntı adresinde.');
  assert.equal(forVoice('panels.js ve izin.mjs değişti.'), 've değişti.');
  assert.equal(forVoice('web/src/panels.js değişti'), 'değişti');
  assert.equal(forVoice('Kod: `rm -rf x` yazdım.'), 'Kod: yazdım.'); // iki nokta sesli okunmaz, yalnizca durak
  assert.equal(forVoice('Numara 05321234567 kayıtlı.'), 'Numara kayıtlı.');
});

test('forVoice: tarihler dogal, sayilar ve gunluk yazi bozulmaz', () => {
  assert.equal(forVoice('Görev 2026-12-07 tarihinde yazıldı.'), 'Görev 7 Aralık 2026 tarihinde yazıldı.');
  assert.equal(forVoice('Güncelleme 2026-03-04T10:15:00Z'), 'Güncelleme 4 Mart 2026 saat 10.15');
  assert.equal(forVoice('Teslim 07.12.2026 olarak kaydedildi.'), 'Teslim 7 Aralık 2026 olarak kaydedildi.');
  assert.equal(forVoice('Fiyat 2.500 TL, 3 ürün, ve/veya 1/2 oranında.'), 'Fiyat 2.500 TL, 3 ürün, ve/veya 1/2 oranında.');
  assert.equal(forVoice('Bugün hava 12 derece, yarın yağmur var.'), 'Bugün hava 12 derece, yarın yağmur var.');
});

test('izin sorusu: dosya adi, yol, komut metni okunmaz; kisa ve dogal', () => {
  const cases = [
    [{ tool: 'Write', detail: 'C:\\Isler\\yeni-rapor.txt', reason: 'çalışma klasöründe yeni dosya' }, 'İşler klasöründe yeni bir dosya oluşturayım mı?'],
    [{ tool: 'Write', detail: 'D:\\xq7\\a.txt', reason: 'çalışma klasörü dışına yazma' }, 'Çalışma klasöründe yeni bir dosya oluşturayım mı?'],
    [{ tool: 'Write', detail: 'C:\\Isler\\a.txt', reason: 'var olan dosyanın üzerine yazma' }, 'Bir dosyanın üstüne yazmam gerekiyor, yazayım mı?'],
    [{ tool: 'Edit', detail: 'C:\\Isler\\nerv\\brain\\core.mjs' }, 'Bir dosyayı değiştireyim mi?'],
    [{ tool: 'Bash', detail: 'npm install lodash' }, 'Bir program kurmam gerekiyor, kurayım mı?'],
    [{ tool: 'PowerShell', detail: 'Remove-Item -Recurse C:\\Isler\\eski' }, 'Bir dosyayı silmem isteniyor. Ekrandan bakıp onaylar mısın?'],
    [{ tool: 'Bash', detail: 'npx wrangler deploy' }, 'Yeni sürümü yayınlayayım mı?'],
    [{ tool: 'Bash', detail: 'curl -X POST https://ornek.test/x' }, 'Dışarıya bir şey göndermem isteniyor, ekrandan onaylar mısın?'],
    [{ tool: 'Bash', detail: 'node scripts/build.mjs --fast' }, 'Bir komut çalıştırmam gerekiyor, çalıştırayım mı?'],
  ];
  for (const [a, want] of cases) {
    const q = approvalQuestion(a);
    assert.equal(q, want);
    assert.ok(words(q) <= 10, q);
    assert.doesNotMatch(q, /[\\/]|\.\w{2,4}\b|--|npm|wrangler|curl/);
  }
});

test('art arda birden cok izin tek tek okunmaz', () => {
  const list = [{ tool: 'Edit', detail: 'a.js' }, { tool: 'Bash', detail: 'npm test' }, { tool: 'Write', detail: 'C:\\Isler\\b.md' }];
  assert.equal(approvalsSpeech(list, 3), '3 izin bekliyor, ekrana bakar mısın?');
  assert.equal(approvalsSpeech([list[0]], 2), '2 izin bekliyor, ekrana bakar mısın?');
  assert.equal(approvalsSpeech([list[0]], 1), 'Bir dosyayı değiştireyim mi?');
  assert.equal(approvalsSpeech([], 2), '');
});

test('placeOf: bilinen son klasor dogal adla, bilinmeyen "calisma klasorunde"', () => {
  assert.equal(placeOf('C:\\Isler\\x.txt'), 'İşler klasöründe');
  assert.equal(placeOf('C:\\Users\\deneme\\Desktop\\x.txt'), 'Masaüstü klasöründe');
  assert.equal(placeOf('C:\\a1b2\\x.txt'), 'çalışma klasöründe');
});
