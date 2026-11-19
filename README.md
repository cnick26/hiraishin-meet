# Dispari din cadru

Extensie de Chrome pentru apelurile video din browser. Îți duci două degete la frunte, le ții o jumătate de secundă și dispari din imagine: un fulger galben, silueta ta se strânge într-o rază de lumină, iar ceilalți văd camera goală. Același gest te aduce înapoi.

E făcută pentru Google Meet. Pe Zoom și Teams în browser există un comutator, oprit la instalare. Ce a fost încercat și ce nu e în tabelul „Ce a fost probat și ce nu”: pe scurt, gestul și efectul au fost încercate de un om pe Meet, dar ce ajunge la ceilalți dintr-un apel încă nu.

Imaginea camerei se prelucrează doar în browserul tău. Extensia nu face nicio cerere de rețea.

## Instalare

Îți trebuie Google Chrome la zi (a fost încercată pe versiunea 157; manifestul cere cel puțin 116, neîncercată pe versiuni vechi). Nu îți trebuie Node sau altceva instalat.

1. Ia folderul extensiei, într-unul din două feluri:
   - din repo: folderul `extension/`, așa cum e;
   - din arhivă, dacă ai primit-o: dezarhivează `dispari-din-cadru-0.1.0.zip`; iese un folder `dispari-din-cadru/`. Arhiva nu e în repo; se face cu `npm run zip` (vezi „Pentru cine lucrează la cod”).
2. În Chrome, deschide `chrome://extensions`.
3. Pornește „Developer mode” (comutatorul din dreapta sus).
4. Apasă „Load unpacked” și alege folderul de la pasul 1 (cel în care se află `manifest.json`).
5. În listă apare „Dispari din cadru”. Dacă vrei iconița la îndemână, apasă piesa de puzzle din bara Chrome și fixeaz-o.
6. **Reîncarcă pagina de apel** (F5) dacă era deja deschisă. Fără asta extensia nu face nimic în ea.

**De fiecare dată când reîncarci extensia** (săgeata rotundă din `chrome://extensions`, de pildă după ce ai luat o variantă nouă din repo), reîncarcă și pagina de apel. Dacă n-o reîncarci, pagina își ia singură, în câteva secunde, partea nouă care prelucrează imaginea (între timp camera trece neatinsă, cu tine în cadru), dar bucata de cod pusă în pagină la încărcarea ei rămâne cea veche până la F5. O variantă nouă e întreagă abia după reîncărcarea paginii.

Folderul trebuie să rămână pe disc cât folosești extensia: Chrome o încarcă de acolo la fiecare pornire. Dacă îl muți, repeți pașii 2-4.

De știut:

- La instalare, Chrome arată că extensia poate citi și schimba datele de pe `meet.google.com`, `zoom.us` și adresele Teams. E accesul de care are nevoie ca să stea între cameră și pagina de apel.
- O extensie încărcată așa e „în mod dezvoltator”: Chrome poate afișa din când în când un avertisment despre asta.
- Pe un calculator administrat de firmă, „Load unpacked” poate fi blocat. Atunci extensia nu se poate instala pe calea asta.

## Folosire

### 1. Intră în apel ca de obicei

Extensia pornește singură când Meet îți cere camera. Întâi își încarcă modelele (o secundă și jumătate pe calculatorul de probă; pe altul poate dura mai mult); până atunci și oricând nu faci gestul, cadrele camerei merg mai departe neatinse.

### 2. Ieși o dată din cadru, ca extensia să salveze fundalul

Ca să te poată scoate din imagine, extensia trebuie să știe cum arată camera fără tine.

- **Calea bună:** ieși două-trei secunde complet din cadru, o singură dată, la început. Când extensia vede cadrul gol (nicio siluetă, nicio mână, nicio față) timp de o secundă, îl fotografiază întreg și îl ține ca fundal fix. De aici nu-l mai schimbă cât stai în fața lui. Fereastra extensiei (apasă pe iconiță) scrie atunci „Fundal salvat cu cadrul gol.”
- **Dacă nu ieși deloc:** extensia adună fundalul din zonele în care nu stai, iar fereastra ei scrie „Fundal adunat pe lângă tine”, cu un procent. Ce e exact în spatele tău rămâne necunoscut până te miști și e umplut cu o culoare luată din vecinătate: în locul tău se vede o pată moale, nu peretele. Merge, dar arată vizibil mai slab.

Fundalul salvat se reface singur de fiecare dată când ieși iar din cadru cel puțin două-trei secunde. Dacă ai mutat camera sau s-a schimbat mult lumina și nu vrei să te ridici de două ori, apasă „Reînvață fundalul” și ieși din cadru.

### 3. Fă gestul

Vârful arătătorului și al mijlociului, lipite unul de altul, la frunte. Celelalte degete strânse. Ține așa o jumătate de secundă. Cât ții, la vârful degetelor se adună o lumină: e semnul că gestul a fost recunoscut. Lumina e desenată în imaginea camerei, deci o văd și ceilalți din apel.

Gestul e gândit să nu pornească dacă treci doar cu mâna prin fața feței, dacă ridici un singur deget, dacă ții degetele depărtate sau dacă duci mâna la bărbie. Asta e testat pe puncte de mână generate, nu pe un om: dacă îți freci fruntea cu două degete lipite mai mult de o jumătate de secundă, pornește.

### 4. Revino

Fă același gest încă o dată. Lumina de la vârful degetelor apare și cât ești ascuns, ca să vezi că gestul e prins.

Fără gest, se poate și așa:

- de la tastatură: `Ctrl+Shift+9` (pe macOS `Command+Shift+9`); se schimbă în `chrome://extensions/shortcuts`. Apăsarea tastelor n-a fost încercată încă; comanda pe care o trimit, da;
- din fereastra extensiei: butonul „Dispari” / „Revino”.

Comenzile ajung doar la fila în care camera merge în acel moment.

Dacă oprești camera cât ești ascuns, la repornire ești din nou în cadru (dacă pagina nu ținea deschisă și altă imagine a camerei).

### Ca să știi sigur dacă ești ascuns

Uită-te la propria imagine din apel: acolo vezi exact ce văd ceilalți. Fereastra extensiei spune și ea „Ești ascuns”, dar ea arată ce a hotărât extensia, nu ce a ajuns la ceilalți.

### Pornit și oprit

Comutatorul din fereastra extensiei o oprește: efectul și gestul dispar pe loc, iar cadrele trec neschimbate.

Ca să iasă cu totul din drum (sau ca să intre, dacă era oprită când ai pornit camera), **oprește și repornește camera în apel** sau reîncarcă pagina. Extensia se agață de cameră în clipa în care pagina o cere: o cameră pornită cu extensia oprită rămâne neatinsă până la următoarea pornire. Pe Meet, extensia stă și după prelucrarea paginii (vezi „Cum lucrează”); ca să iasă și de acolo, oprește-o din comutator și reîncarcă pagina.

Comutatorul pentru Zoom și Teams se aplică la fel: de la **următoarea pornire a camerei** în apel (oprește-o și repornește-o), fără să reîncarci pagina.

### Dacă gestul nu e prins

În fereastra extensiei, la „Mai multe”, bifează „Arată punctele mâinii și zona frunții”. Peste imagine apar punctele mâinii (vârfurile arătătorului și mijlociului cu roșu) și un oval albastru pe frunte. Gestul e valid când cele două puncte roșii sunt lipite și în oval. Desenul îl văd și ceilalți din apel, deci e doar pentru reglaj.

Pragurile (cât de lipite degetele, cât de mare zona frunții, cât se ține) sunt la începutul fișierului `extension/src/core/gesture.js`, în `DEFAULTS`. După o schimbare, apasă săgeata de reîncărcare a extensiei în `chrome://extensions` și reîncarcă pagina de apel.

## Ce nu face

- **Nu ascunde sunetul.** Microfonul rămâne neatins: ceilalți te aud în continuare.
- **Nu are sunet de efect.**
- **Nu șterge umbra și reflexia ta.** Ce se vede din tine în afara siluetei (umbra pe perete, reflexia într-un geam) rămâne în imagine.
- **Fundalul e o fotografie, nu o imagine vie.** Cât ești ascuns, ceilalți văd cadrul gol salvat, nemișcat: cine trece prin spatele tău nu apare, iar dacă se schimbă lumina din cameră, fotografia rămâne cum era până ieși iar din cadru sau apeși „Reînvață fundalul”. (Dacă n-ai ieșit niciodată din cadru, fundalul adunat pe lângă tine se completează doar unde lipsea; ce a fost prins o dată rămâne așa, cu tot cu ce era atunci în imagine.)
- **Dacă fundalul nu e învățat deloc** (de pildă stai foarte aproape și acoperi toată imaginea), cât ești ascuns se vede o culoare plină, nu camera goală.
- **Consumă cât e pornită.** Cât merge camera, extensia caută mâna în imagine de 7-8 ori pe secundă (de vreo 15, cât e o mână în cadru), chiar dacă nu faci gestul. Pe un laptop pe baterie se simte. Cât nu ai nevoie de ea, oprește-o din comutator.
- **Nu stinge camera dacă pagina o lasă pornită fără s-o oprească.** O pagină care renunță la cameră fără s-o oprească explicit o lasă aprinsă până închizi fila. Meet o oprește explicit.
- **Nu merge în aplicațiile instalate** (Zoom sau Teams de desktop), doar în Chrome.
- **Zoom și Teams în browser:** comutatorul e la „Mai multe”, oprit la instalare. Pe paginile lor fără cont, camera cerută de pagină trece prin extensie; într-un apel real nu a fost încercată.
- **Efectele de fundal ale Meet** (estompare, fundal virtual): extensia e făcută să meargă cu ele, dar împreună, într-un apel, n-au fost încă probate. Cum e gândit: omul e scos din imagine la cameră, înainte ca Meet să-și pună fundalul, deci cât ești ascuns Meet își arată fundalul lui peste tot (sau estompează camera goală); luminile efectului se desenează după Meet, peste imaginea pe care o vezi tu și pe care o primesc ceilalți, ca să nu le taie fundalul lui. Partea cu luminile e probată doar pe o pagină locală care imită felul în care Meet își prelucrează imaginea. Ce nu se știe încă: cum arată clipa dispariției pe Meet-ul adevărat și dacă, pentru o clipă, în locul tău se vede camera reală prin fundalul virtual.
- **Pe un calculator lent gestul poate să nu fie prins.** Îi trebuie cel puțin vreo 4 analize pe secundă (cifra e în fereastra extensiei). Sub atât rămân butonul și scurtătura.
- **Două fluxuri de cameră pornite deodată în aceeași pagină** (de pildă o previzualizare și apelul) împart aceeași prelucrare, deci cât ești ascuns fiecare are cam jumătate din cadre. Dacă au mărimi diferite, fiecare își învață fundalul separat.

## Ce a fost probat și ce nu

| Ce | Stare |
|---|---|
| Chrome 157 și Chromium 159 pe Linux, cu cameră falsă, pe o pagină de probă cu regulile de securitate ale Meet | probat automat (`npm run test:e2e`: 29 de verificări cu un video cu un om, 28 cu modelul de test al browserului) |
| `meet.google.com` fără cont: pagina aplicației Meet își cere singură camera, iar cererea trece prin extensie | probat automat |
| Gestul făcut de un om în fața camerei | încercat de un singur om, pe camera unui laptop, în Chrome pe Linux: gestul a fost prins și a pornit dispariția și revenirea, cu pragurile din repo. Pe alte mâini, camere și lumini, neprobat; logica e testată în rest pe puncte de mână generate |
| Meet în Chrome-ul obișnuit, cu cont | încercat de același om, singur în apel, fără al doilea participant |
| Ce ajunge la ceilalți dintr-un apel Meet | neprobat |
| Statul ascuns mai multe minute, cu fundalul salvat | neprobat pe o cameră reală |
| Efectele de fundal ale Meet împreună cu extensia | neprobat pe Meet. Luminile puse după prelucrarea paginii: probat automat pe o pagină locală care imită lanțul lui Meet (`node test/e2e/dupa-meet.mjs`: 61 de verificări, în cinci variante) |
| Windows și macOS | neprobat |
| Zoom și Teams în browser, într-un apel | neprobat |

Pe o placă video integrată de laptop (AMD Radeon 610M), la 1280×720: 30 de cadre pe secundă în mod obișnuit; cât ești ascuns, între 14 și 28, de regulă peste 20.

## Cum lucrează, pe scurt

- `src/hook.js` rulează în pagina de apel înaintea scripturilor ei. Când pagina cere camera, îi dă înapoi un flux care arată la fel, dar ale cărui cadre trec prin extensie. Cât nu se întâmplă nimic, cadrele merg mai departe neatinse.
- Tot `src/hook.js`, doar pe Meet, se așază și după prelucrarea paginii. Meet își trece imaginea camerei prin fundalul virtual sau estompare și o scrie într-un generator al lui, din care pleacă și imaginea ta proprie, și cea trimisă celorlalți. Extensia îi dă paginii un generator prin care cadrele trec și pe la ea: acolo pune luminile efectului, care altfel ar fi tăiate de fundalul lui Meet. Cât nu e niciun efect, cadrele trec neatinse. Dacă pagina nu-și face un asemenea generator, luminile se desenează la cameră, ca pe celelalte site-uri.
- `frame.html` cu `src/frame.js` e o pagină a extensiei, pusă invizibil în pagina de apel. Primește de câteva ori pe secundă o copie a imaginii și caută mâna, fața și silueta cu MediaPipe. Cât ține efectul, primește fiecare cadru și îl desenează.
- `src/core/gesture.js` hotărăște din punctele mâinii și ale feței dacă gestul e făcut; `src/core/states.js` ține starea (în cadru, dispare, ascuns, revine).
- `src/render.js` și `src/timeline.js` desenează efectul și țin fundalul gol.
- `vendor/` și `models/` sunt biblioteca MediaPipe și modelele ei, puse în extensie ca să nu se descarce nimic.

Ce se întâmplă când ceva nu merge:

- **Cât ești în cadru**, o eroare a extensiei lasă cadrele să treacă neatinse.
- **Cât ești ascuns**, un cadru care nu s-a putut prelucra nu iese brut (te-ar arăta): se repetă ultima imagine desenată. Dacă prelucrarea nu-și revine în 3-4 secunde, extensia renunță și camera merge iar neatinsă, **cu tine în ea**. La fel dacă extensia e reîncărcată sau scoasă în timpul apelului (după o reîncărcare, extensia își revine singură în câteva secunde, cu tine în cadru). E o alegere: mai bine apari decât să rămâi cu imaginea înghețată într-un apel.
- Dacă prelucrarea dă erori cadru după cadru pe placa video, extensia încearcă o dată pe procesor. Dacă nici așa nu merge, se oprește, iar fereastra ei spune asta.

## Confidențialitate

- Extensia nu face cereri de rețea. Paginile ei, în care rulează MediaPipe, au o regulă de securitate care le interzice (`connect-src 'self'` în `manifest.json`), iar proba automată numără la fiecare rulare cererile pornite din ele (trebuie să fie zero). Cele două scripturi puse în pagina de apel (`hook.js`, `bridge.js`) nu conțin niciun apel de rețea; proba nu le poate deosebi de cererile paginii, deci pentru ele dovada e codul.
- Biblioteca MediaPipe e fixată la versiunea 0.10.35. Versiunile de la 1.0.0 în sus trimit la Google statistici de utilizare; `scripts/vendor.mjs` refuză să le pună în extensie.
- Permisiunile: `storage`, pentru setările tale, și accesul la `meet.google.com`, `*.zoom.us` și adresele Teams, ca să poată sta între cameră și pagină. Pe Zoom și Teams scriptul extensiei se încarcă, dar nu atinge camera cât comutatorul lor e oprit.

## Pentru cine lucrează la cod

Îți trebuie Node 22.2 sau mai nou.

```
npm install                 # uneltele de test; extensia însăși nu are nevoie de ele
npm test                    # testele de logică: gestul, stările, cronologia efectului
npx playwright install chromium   # o singură dată, browserul pentru proba automată
npm run test:e2e            # proba automată, într-un Chromium separat, cu cameră falsă
npm run test:dupa-meet      # proba luminilor puse după prelucrarea paginii de apel (în Google Chrome instalat)
npm run zip                 # face dist/dispari-din-cadru-<versiune>.zip
```

Proba automată nu pornește camera reală și nu atinge profilul tău de Chrome: folosește un profil temporar și camera falsă a browserului. Opțiuni:

- `node test/e2e/run.mjs --chrome`: în Google Chrome instalat, în loc de Chromium;
- `--video=<fișier .mjpeg sau .y4m>`: un video cu un om, în loc de modelul de test al browserului;
- `--url=https://meet.google.com/<cale>`: aceeași probă pe o pagină reală, fără cont și fără clicuri;
- `--other-sites`: cu comutatorul pentru Zoom și Teams pornit, pentru o adresă de-a lor dată la `--url`;
- `--headed`: cu fereastră; `--software`: fără placa video.

Cadrele efectului se salvează în `test/e2e/.tmp/cadre/`.

`node test/e2e/dupa-meet.mjs --video=<fișier .mjpeg cu un om>` încearcă luminile puse după prelucrarea paginii, pe o pagină locală care imită lanțul lui Meet (cu `--chromium`, în Chromium-ul Playwright); câte un cadru din fiecare variantă rămâne în `test/e2e/.tmp/dupa-meet/`.

`npm run build` verifică doar că extensia e completă. `node scripts/vendor.mjs` reface `vendor/` și `models/` din `node_modules` și de pe internet, cu suma de control a fiecărui model verificată; e nevoie de el doar dacă schimbi versiunea bibliotecii.

## Licențe

MediaPipe Tasks Vision și modelele din `extension/models/` sunt ale autorilor MediaPipe, sub Apache-2.0 (`extension/vendor/tasks-vision/LICENSE.txt`, `extension/vendor/NOTICE.txt`).
