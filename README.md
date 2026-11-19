# Dispari din cadru

Extensie de Chrome pentru apelurile video din browser. Îți duci două degete la frunte, le ții o jumătate de secundă și dispari din imagine: un fulger galben, silueta ta se strânge într-o rază de lumină, iar ceilalți văd camera goală. Același gest te aduce înapoi.

Merge pe Google Meet. Pe Zoom și Teams în browser există un comutator, oprit la instalare (vezi „Ce nu face”).

Imaginea camerei se prelucrează doar în browserul tău. Extensia nu face nicio cerere de rețea.

## Instalare

Îți trebuie Google Chrome, versiunea 116 sau mai nouă. Nu îți trebuie Node sau altceva instalat.

1. Ia folderul extensiei, într-unul din două feluri:
   - din repo: folderul `extension/`, așa cum e;
   - din arhivă: dezarhivează `dispari-din-cadru-0.1.0.zip`; iese un folder `dispari-din-cadru/`.
2. În Chrome, deschide `chrome://extensions`.
3. Pornește „Developer mode” (comutatorul din dreapta sus).
4. Apasă „Load unpacked” și alege folderul de la pasul 1 (cel în care se află `manifest.json`).
5. În listă apare „Dispari din cadru”. Dacă vrei iconița la îndemână, apasă piesa de puzzle din bara Chrome și fixeaz-o.

Folderul trebuie să rămână pe disc cât folosești extensia: Chrome o încarcă de acolo la fiecare pornire. Dacă îl muți, repeți pașii 2-4.

După instalare, reîncarcă pagina de Meet dacă era deja deschisă.

## Folosire

### 1. Intră în apel ca de obicei

Extensia pornește singură când Meet îți cere camera. În prima secundă sau două își încarcă modelele; până atunci și oricând nu faci gestul, camera merge mai departe neatinsă.

### 2. Lasă extensia să învețe fundalul

Ca să te poată scoate din imagine, extensia trebuie să știe cum arată camera fără tine. Sunt două căi:

- **Cea sigură:** ieși două-trei secunde complet din cadru, o singură dată, la început. Extensia ține minte toată camera.
- **Fără să faci nimic:** extensia adună singură fundalul din zonele în care nu stai. Ce e exact în spatele tău rămâne necunoscut până te miști și e umplut, la nevoie, cu o culoare luată din vecinătate. Arată mai slab decât prima cale.

Apasă pe iconița extensiei: fereastra ei arată cât din fundal e învățat. Dacă ai mutat camera sau s-a schimbat mult lumina, apasă „Reînvață fundalul” și ieși iar din cadru.

### 3. Fă gestul

Vârful arătătorului și al mijlociului, lipite unul de altul, la frunte. Celelalte degete strânse. Ține așa o jumătate de secundă. Cât ții, la vârful degetelor se adună o lumină: e semnul că gestul a fost recunoscut.

Gestul nu pornește dacă treci doar cu mâna prin fața feței, dacă ridici un singur deget, dacă ții degetele depărtate sau dacă duci mâna la bărbie.

### 4. Revino

Fă același gest încă o dată. Lumina de la vârful degetelor apare și cât ești ascuns, ca să vezi că gestul e prins.

Fără gest, se poate și așa:

- de la tastatură: `Alt+Shift+D` (se schimbă în `chrome://extensions/shortcuts`);
- din fereastra extensiei: butonul „Dispari” / „Revino”.

### Pornit și oprit

Comutatorul din fereastra extensiei o oprește de tot: camera merge neatinsă, ca fără extensie.

După ce o pornești sau o oprești, **oprește și repornește camera în apel** (sau reîncarcă pagina). Extensia se agață de cameră în clipa în care pagina o cere, deci schimbarea se vede la următoarea pornire a camerei.

### Dacă gestul nu e prins

În fereastra extensiei, la „Mai multe”, bifează „Arată punctele mâinii și zona frunții”. Peste imagine apar punctele mâinii (vârfurile arătătorului și mijlociului cu roșu) și un oval albastru pe frunte. Gestul e valid când cele două puncte roșii sunt lipite și în oval. Desenul îl văd și ceilalți din apel, deci e doar pentru reglaj.

Pragurile (cât de lipite degetele, cât de mare zona frunții, cât se ține) sunt la începutul fișierului `extension/src/core/gesture.js`, în `DEFAULTS`. După o schimbare, apasă săgeata de reîncărcare a extensiei în `chrome://extensions` și reîncarcă pagina de apel.

## Ce nu face

- **Nu ascunde sunetul.** Microfonul rămâne neatins: ceilalți te aud în continuare.
- **Nu are sunet de efect.**
- **Nu șterge umbra și reflexia ta.** Ce se vede din tine în afara siluetei (umbra pe perete, reflexia într-un geam) rămâne în imagine.
- **Fundalul din spatele tău e o imagine ținută minte, nu una vie.** Dacă cineva trece prin spatele tău cât ești ascuns, apare doar în jurul locului în care stai, nu și în dreptul tău.
- **Nu merge în aplicațiile instalate** (Zoom sau Teams de desktop), doar în Chrome.
- **Zoom și Teams în browser:** comutatorul e la „Mai multe”, oprit la instalare. Pe paginile lor fără cont, camera cerută de pagină trece prin extensie; într-un apel real nu a fost încercată.
- **Efectele de fundal ale Meet** (estompare, fundal virtual): nu a fost încercată împreună cu ele. Extensia îi dă lui Meet o imagine de cameră obișnuită, deci Meet ar trebui să-și pună efectul peste ea; pentru prima încercare, ține-le oprite.
- **Două camere pornite deodată în aceeași pagină** împart aceeași prelucrare, deci cât ești ascuns imaginea are cam jumătate din cadre.

## Ce a fost probat și ce nu

| Ce | Stare |
|---|---|
| Chrome 157 și Chromium 159 pe Linux, cu cameră falsă, pe o pagină de probă cu regulile de securitate ale Meet | probat automat (`npm run test:e2e`) |
| `meet.google.com` fără cont: pagina aplicației Meet își cere singură camera, iar cererea trece prin extensie | probat automat |
| Un apel Meet real, cu oameni | neprobat |
| Gestul făcut de un om în fața camerei | neprobat; logica lui e testată pe puncte de mână generate, nu pe imagini reale |
| Windows și macOS | neprobat |
| Zoom și Teams în browser, într-un apel | neprobat |

Pe o placă video integrată de laptop (AMD Radeon 610M), la 1280×720: 30 de cadre pe secundă în mod obișnuit; cât ești ascuns, între 14 și 28, de regulă peste 20.

## Cum lucrează, pe scurt

- `src/hook.js` rulează în pagina de apel înaintea scripturilor ei. Când pagina cere camera, îi dă înapoi un flux care arată la fel, dar ale cărui cadre trec prin extensie. Cât nu se întâmplă nimic, cadrele merg mai departe neatinse.
- `frame.html` cu `src/frame.js` e o pagină a extensiei, pusă invizibil în pagina de apel. Primește de câteva ori pe secundă o copie a imaginii și caută mâna, fața și silueta cu MediaPipe. Cât ține efectul, primește fiecare cadru și îl desenează.
- `src/core/gesture.js` hotărăște din punctele mâinii și ale feței dacă gestul e făcut; `src/core/states.js` ține starea (în cadru, dispare, ascuns, revine).
- `src/render.js` și `src/timeline.js` desenează efectul și țin fundalul gol.
- `vendor/` și `models/` sunt biblioteca MediaPipe și modelele ei, puse în extensie ca să nu se descarce nimic.

Orice eroare a extensiei lasă camera exact cum era.

## Confidențialitate

- Extensia nu face cereri de rețea. Paginile ei au o regulă de securitate care le interzice (`connect-src 'self'` în `manifest.json`), iar proba automată verifică asta la fiecare rulare.
- Biblioteca MediaPipe e fixată la versiunea 0.10.35. Versiunile de la 1.0.0 în sus trimit la Google statistici de utilizare; `scripts/vendor.mjs` refuză să le pună în extensie.
- Singura permisiune cerută e `storage`, pentru setările tale. Extensia rulează doar pe `meet.google.com`, `*.zoom.us` și pe adresele Teams.

## Pentru cine lucrează la cod

Îți trebuie Node 22 sau mai nou.

```
npm install                 # uneltele de test; extensia însăși nu are nevoie de ele
npm test                    # testele de logică: gestul, stările, cronologia efectului
npx playwright install chromium   # o singură dată, browserul pentru proba automată
npm run test:e2e            # proba automată, într-un Chromium separat, cu cameră falsă
npm run zip                 # face dist/dispari-din-cadru-<versiune>.zip
```

Proba automată nu pornește camera reală și nu atinge profilul tău de Chrome: folosește un profil temporar și camera falsă a browserului. Opțiuni:

- `node test/e2e/run.mjs --chrome`: în Google Chrome instalat, în loc de Chromium;
- `--video=<fișier .mjpeg sau .y4m>`: un video cu un om, în loc de modelul de test al browserului;
- `--url=https://meet.google.com/<cale>`: aceeași probă pe o pagină reală, fără cont și fără clicuri;
- `--other-sites`: cu comutatorul pentru Zoom și Teams pornit, pentru o adresă de-a lor dată la `--url`;
- `--headed`: cu fereastră; `--software`: fără placa video.

Cadrele efectului se salvează în `test/e2e/.tmp/cadre/`.

`npm run build` verifică doar că extensia e completă. `node scripts/vendor.mjs` reface `vendor/` și `models/` din `node_modules` și de pe internet, cu suma de control a fiecărui model verificată; e nevoie de el doar dacă schimbi versiunea bibliotecii.

## Licențe

MediaPipe Tasks Vision și modelele din `extension/models/` sunt ale autorilor MediaPipe, sub Apache-2.0 (`extension/vendor/tasks-vision/LICENSE.txt`, `extension/vendor/NOTICE.txt`).
