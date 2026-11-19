# Dispari din cadru

Extensie de Chrome pentru apelurile video din browser. Îți duci două degete la frunte, le ții o jumătate de secundă și dispari din imagine: un fulger galben, silueta ta se strânge într-o rază de lumină, iar ceilalți văd camera goală. Același gest te aduce înapoi.

E făcută pentru Google Meet. Pe Zoom și Teams în browser există un comutator, oprit la instalare. Ce a fost încercat și ce nu e în tabelul „Ce a fost probat și ce nu”: pe scurt, gestul și dispariția au fost încercate de un om într-un apel Meet pe versiuni mai vechi; versiunea de acum e probată automat, pe o cameră falsă, și încă nu într-un apel.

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

**De fiecare dată când reîncarci extensia** (săgeata rotundă din `chrome://extensions`, de pildă după ce ai luat o variantă nouă din repo), reîncarcă și pagina de apel. Dacă n-o reîncarci, pagina își revine singură în câteva secunde (între timp camera trece neatinsă, cu tine în cadru) și o cameră pornită de atunci trece din nou prin extensie, dar bucata de cod pusă în pagină la încărcarea ei rămâne cea veche până la F5, iar comutatoarele schimbate după reîncărcare nu ajung la ea. O variantă nouă e întreagă abia după reîncărcarea paginii.

Folderul trebuie să rămână pe disc cât folosești extensia: Chrome o încarcă de acolo la fiecare pornire. Dacă îl muți, repeți pașii 2-4.

De știut:

- La instalare, Chrome arată că extensia poate citi și schimba datele de pe `meet.google.com`, `zoom.us` și adresele Teams. E accesul de care are nevoie ca să stea între cameră și pagina de apel.
- O extensie încărcată așa e „în mod dezvoltator”: Chrome poate afișa din când în când un avertisment despre asta.
- Pe un calculator administrat de firmă, „Load unpacked” poate fi blocat. Atunci extensia nu se poate instala pe calea asta.

## Folosire

### 1. Intră în apel ca de obicei

Extensia pornește singură când Meet îți cere camera. Întâi își încarcă modelele (o secundă și jumătate pe calculatorul de probă; pe altul poate dura mai mult); până atunci și oricând nu faci gestul, cadrele camerei merg mai departe neatinse.

### 2. Ieși două secunde din cadru

Ca să te scoată din imagine, extensia are nevoie de o fotografie a camerei fără tine: pe ea o arată în locul tău. **Fără fotografia asta nu te ascunde deloc.** Nu încearcă să ghicească ce e în spatele tău.

- La câteva secunde după ce pornește camera, sus pe pagina apelului apare un rând pe care îl vezi doar tu: „Ca să poți dispărea, ieși două secunde cu totul din cadru: așa țin minte camera goală.”
- Ieși complet din imagine, cu tot cu mâini. Când cadrul e gol și nemișcat, extensia îl fotografiază singură. Rândul devine: „Gata, am camera goală. De acum gestul te ascunde.” și rămâne cât să-l citești după ce te întorci.
- Dacă faci gestul înainte, nu se întâmplă nimic în imaginea pe care o văd ceilalți, iar rândul spune: „Încă nu te pot ascunde: n-am imaginea camerei goale. Ieși două secunde cu totul din cadru.”

Fotografia e una singură pentru toată pagina: rămâne și dacă oprești și repornești camera în același apel, cât camera n-a stat oprită mai mult de un minut. Se pierde la reîncărcarea paginii. Se reface singură de fiecare dată când cadrul e iar gol.

Cât ești în cadru, extensia compară cam o dată pe secundă fotografia cu ce vede camera pe lângă tine. Dacă nu se mai potrivesc (ai mișcat camera sau capacul laptopului, s-a aprins sau s-a stins o lumină), fotografia nu mai e bună: rândul spune „S-a mișcat camera sau s-a schimbat lumina. Ca să mai poți dispărea, ieși iar două secunde din cadru.” și gestul nu te mai ascunde până ieși din nou. Dacă imaginea revine cum era, fotografia redevine bună singură. O schimbare de lumină care atinge toată imaginea la fel (camera își potrivește expunerea) nu o strică: fotografia e adusă la lumina de acum.

Fereastra extensiei (apasă pe iconiță) spune și ea cum stă: „Am imaginea camerei goale: gestul te ascunde.” sau ce ai de făcut. Butonul „Refă imaginea camerei goale” o uită pe cea de acum; următoarea se ia când ieși din cadru.

### 3. Fă gestul

Vârful arătătorului și al mijlociului, lipite unul de altul, la frunte. Celelalte degete strânse. Ține așa o jumătate de secundă. Cât ții, la vârful degetelor se adună o lumină: e semnul că gestul a fost recunoscut. Lumina e desenată în imaginea camerei, deci o văd și ceilalți din apel. (Fără fotografia camerei goale lumina nu apare: atunci extensia nu schimbă nimic în imagine.)

Gestul e gândit să nu pornească dacă treci doar cu mâna prin fața feței, dacă ridici un singur deget, dacă ții degetele depărtate sau dacă duci mâna la bărbie. Asta e testat pe puncte de mână generate, nu pe un om: dacă îți freci fruntea cu două degete lipite mai mult de o jumătate de secundă, pornește.

### 4. Revino

Fă același gest încă o dată. Lumina de la vârful degetelor apare și cât ești ascuns, ca să vezi că gestul e prins. Revenirea merge mereu, și dacă între timp fotografia nu mai e bună.

Fără gest, se poate și așa:

- de la tastatură: `Ctrl+Shift+9` (pe macOS `Command+Shift+9`); se schimbă în `chrome://extensions/shortcuts`. Apăsarea tastelor n-a fost încercată; comanda pe care o trimit, da;
- din fereastra extensiei: butonul „Dispari” / „Revino”. „Dispari” e stins cât nu există o fotografie bună.

Comenzile merg la fila în care ești. Cu două apeluri deschise în două file, fiecare filă are starea ei, iar fereastra extensiei o arată pe a filei din față; dacă acolo nu merge nicio cameră, dar în alta da, îți spune.

Dacă oprești camera cât ești ascuns, la repornire ești din nou în cadru (dacă pagina nu ținea deschisă și altă imagine a camerei).

### Ca să știi sigur dacă ești ascuns

Uită-te la propria imagine din apel: acolo vezi exact ce văd ceilalți. Fereastra extensiei spune și ea „Ești ascuns”, dar ea arată ce a hotărât extensia, nu ce a ajuns la ceilalți.

### Pe Meet: încadrarea automată și efectele de fundal

Meet poate mări imaginea și o poate decupa în jurul tău (butonul de încadrare de pe propria ta imagine, primul din cele trei care apar când treci cu mouse-ul peste ea; se cheamă „Reîncadrează” sau „Te încadrezi continuu”). Extensia măsoară din mers cât a mărit Meet și de unde a decupat, ca luminile efectului să cadă tot pe tine. Asta e probat doar pe o pagină care imită Meet. Dacă într-un apel luminile cad alături de tine, oprește încadrarea cât folosești gestul.

Cu estompare sau fundal virtual: tu ești scos din imagine la cameră, înainte ca Meet să-și pună fundalul, deci cât ești ascuns Meet își arată fundalul lui peste tot (sau estompează camera goală). Luminile se desenează după Meet, ca să nu le taie fundalul lui.

### Pornit și oprit

Comutatorul din fereastra extensiei o oprește: efectul, gestul și rândul de pe pagină dispar pe loc, iar cadrele trec neschimbate.

Ca să iasă cu totul din drum (sau ca să intre, dacă era oprită când ai pornit camera), **oprește și repornește camera în apel** sau reîncarcă pagina. Extensia se agață de cameră în clipa în care pagina o cere: o cameră pornită cu extensia oprită rămâne neatinsă până la următoarea pornire. Pe Meet, extensia stă și după prelucrarea paginii (vezi „Cum lucrează”); ca să iasă și de acolo, oprește-o din comutator și reîncarcă pagina.

Comutatorul pentru Zoom și Teams se aplică la fel: de la **următoarea pornire a camerei** în apel (oprește-o și repornește-o), fără să reîncarci pagina.

### Dacă gestul nu e prins

În fereastra extensiei, la „Mai multe”, bifează „Arată punctele mâinii și zona frunții”. Peste imagine apar punctele mâinii (vârfurile arătătorului și mijlociului cu roșu) și un oval albastru pe frunte. Gestul e valid când cele două puncte roșii sunt lipite și în oval. Desenul îl văd și ceilalți din apel, deci e doar pentru reglaj.

Pragurile (cât de lipite degetele, cât de mare zona frunții, cât se ține) sunt la începutul fișierului `extension/src/core/gesture.js`, în `DEFAULTS`. După o schimbare, apasă săgeata de reîncărcare a extensiei în `chrome://extensions` și reîncarcă pagina de apel.

## Ce nu face

- **Nu te ascunde fără fotografia camerei goale.** Dacă nu poți ieși din cadru (stai într-un loc din care nu te poți da la o parte), nu ai cum s-o folosești.
- **Nu ascunde sunetul.** Microfonul rămâne neatins: ceilalți te aud în continuare.
- **Nu are sunet de efect.**
- **Nu șterge umbra și reflexia ta.** Fotografia e luată fără tine, deci cât ești ascuns nu apar. Dar în clipa dispariției și a revenirii, ce se vede din tine în afara siluetei (umbra pe perete, reflexia într-un geam) sare o dată cu imaginea.
- **Camera goală e o fotografie, nu o imagine vie.** Cât ești ascuns, ceilalți văd cadrul gol fotografiat, nemișcat: cine trece prin spatele tău nu apare. Dacă miști camera cât ești ascuns, rămâi ascuns cu fotografia veche (ceilalți văd tot încadrarea dinainte); când revii, imaginea sare la cea adevărată și ți se cere o fotografie nouă.
- **Cineva care stă mereu în cadru cu tine** (în spate, pe canapea) face ca fotografia să nu se poată lua: cadrul nu e niciodată gol.
- **Pragurile fotografiei sunt alese pe clipuri făcute, nu pe camere reale**: cât de diferită trebuie să fie imaginea ca fotografia să cadă și cât de nemișcat trebuie să fie cadrul gol. Sunt la începutul fișierului `extension/src/core/photo.js`. Se poate ca pe camera ta să cadă prea ușor sau prea greu.
- **Consumă cât e pornită.** Cât merge camera, extensia caută mâna în imagine de 7-8 ori pe secundă (de vreo 15, cât e o mână în cadru), chiar dacă nu faci gestul. Pe un laptop pe baterie se simte. Cât nu ai nevoie de ea, oprește-o din comutator.
- **Nu stinge camera dacă pagina o lasă pornită fără s-o oprească.** O pagină care renunță la cameră fără s-o oprească explicit o lasă aprinsă până închizi fila. Meet o oprește explicit.
- **Nu merge în aplicațiile instalate** (Zoom sau Teams de desktop), doar în Chrome.
- **Zoom și Teams în browser:** comutatorul e la „Mai multe”, oprit la instalare. Într-un apel real n-a fost încercată. Pe aceste site-uri luminile se desenează la cameră: un fundal virtual al lor le poate tăia.
- **Pe Meet, cu încadrarea automată pornită, nu se știe încă** ce face Meet cu decuparea în clipa în care dispari și în cea în care revii. Dacă o schimbă repede, luminile de la revenire pot cădea alături pentru o clipă.
- **Pe un calculator lent gestul poate să nu fie prins.** Îi trebuie cel puțin vreo 4 analize pe secundă (cifra e în fereastra extensiei). Sub atât rămân butonul și scurtătura.

## Ce a fost probat și ce nu

„Probat automat” înseamnă: într-un browser de probă, cu o cameră falsă care redă un clip (un om decupat pus pe un perete desenat), nu cu o cameră adevărată.

| Ce | Stare |
|---|---|
| Chrome 157 și Chromium 159 pe Linux, pe o pagină de probă cu regulile de securitate ale Meet | probat automat (`npm run test:e2e`): 36 de verificări cu clipul cu om, la 1280×720 și la 1920×1080; 26 cu modelul de test al browserului, unde nu există cadru gol și omul nu poate fi ascuns |
| Cât ești ascuns, imaginea e camera goală | probat automat: față de cadrul gol din clip, imaginea ascunsă diferă cu 1,9 din 255 în medie și cu cel mult 6,8 pe orice pătrat de 32 de puncte (zgomotul clipului) |
| Fără fotografie: gestul refuzat, rândul de pe pagină | probat automat cu comanda din fereastra extensiei; cu gestul făcut de un om, neprobat |
| Fotografia care cade când se mișcă camera | încercat o dată, pe un clip de probă cu imaginea mutată la jumătate: a căzut, a apărut rândul, s-a refăcut la următorul cadru gol; pe clipul nemutat n-a căzut deloc într-un minut. Pe o cameră reală, neprobat |
| `meet.google.com` și `teams.live.com` fără cont: pagina își cere singură camera, iar cererea trece prin extensie | probat automat (17 și 29 de verificări) |
| Luminile puse după prelucrarea paginii, cu mărire și decupaj | probat automat pe o pagină locală care imită lanțul lui Meet (`npm run test:dupa-meet`: 99 de verificări, în șapte variante). Cu mărirea 1,28 și decupajul măsurate în Meet, luminile cad la 2 puncte de om pe o imagine de 1280 (fără potrivire: 131); cu o decupare care se mișcă, la 1 punct (fără potrivire: 72). Pe Meet-ul adevărat, neprobat |
| Reîncărcarea extensiei cu pagina de apel deschisă | probat automat (`npm run test:reincarcare`: 15 verificări, inclusiv o cameră pornită după reîncărcare) |
| Două file cu apel deschis | probat automat (în cele 36): fiecare cu starea ei, comanda dată uneia nu o atinge pe cealaltă |
| O pagină care cere camera de două ori la rând, cum face Teams | măsurat pe o pagină de probă (`node test/e2e/teams-dubla.mjs`): 30 de cadre pe secundă cu omul ascuns, cu una sau cu două camere vii |
| Gestul făcut de un om în fața camerei | încercat de un singur om, pe camera unui laptop, în Chrome pe Linux: gestul a fost prins și a pornit dispariția și revenirea, cu pragurile din repo. Pe alte mâini, camere și lumini, neprobat; logica e testată în rest pe puncte de mână generate |
| Meet în Chrome-ul obișnuit, cu cont | încercat de același om pe versiuni mai vechi: gestul și dispariția au mers; atunci au ieșit trei lucruri reparate de atunci (resturi din om în imaginea ascunsă, lumini căzute alături când Meet mărește imaginea, starea amestecată între file). Versiunea de acum, neîncercată încă într-un apel |
| Ce ajunge la ceilalți dintr-un apel Meet | măsurat în Meet: imaginea trimisă celorlalți e aceeași cu imaginea ta proprie din apel. Nevăzut încă de un al doilea participant |
| Efectele de fundal ale Meet (estompare, fundal virtual) cu versiunea de acum | neprobat |
| Scurtătura de la tastatură | neprobat |
| Windows și macOS | neprobat |
| Zoom și Teams în browser, într-un apel | neprobat |

Pe o placă video integrată de laptop (AMD Radeon 610M), cu camera falsă: la 1280×720, 30 de cadre pe secundă și în mod obișnuit, și cât ești ascuns; la 1920×1080, 30 în mod obișnuit și 28 cât ești ascuns.

## Cum lucrează, pe scurt

- `src/hook.js` rulează în pagina de apel înaintea scripturilor ei. Când pagina cere camera, îi dă înapoi un flux care arată la fel, dar ale cărui cadre trec prin extensie. Cât nu se întâmplă nimic, cadrele merg mai departe neatinse. Dacă pagina ține două camere pornite deodată, același cadru se prelucrează o singură dată pentru amândouă.
- Tot `src/hook.js`, doar pe Meet, se așază și după prelucrarea paginii. Meet își trece imaginea camerei prin fundalul virtual sau estompare și o scrie într-un generator al lui, din care pleacă și imaginea ta proprie, și cea trimisă celorlalți. Extensia îi dă paginii un generator prin care cadrele trec și pe la ea: acolo pune luminile efectului, care altfel ar fi tăiate de fundalul lui Meet. Cât nu e niciun efect, cadrele trec neatinse. Dacă pagina nu-și face un asemenea generator, luminile se desenează la cameră, ca pe celelalte site-uri.
- `frame.html` cu `src/frame.js` e o pagină a extensiei, pusă invizibil în pagina de apel. Primește de câteva ori pe secundă o copie a imaginii și caută mâna, fața și silueta cu MediaPipe. Cât ține efectul, primește fiecare cadru și îl desenează.
- `src/core/gesture.js` hotărăște din punctele mâinii și ale feței dacă gestul e făcut; `src/core/states.js` ține starea (în cadru, dispare, ascuns, revine).
- `src/core/photo.js` ține regulile fotografiei camerei goale: când se ia (cadru gol și nemișcat, cu o clipă de gol înainte și după), cum se compară cu ce vede camera pe lângă om și când cade.
- `src/core/crop.js` află cât a mărit și de unde a decupat pagina de apel: caută imaginea trimisă paginii în imaginea ieșită din ea, pe omul din imagine (fundalul poate fi înlocuit de pagină).
- `src/render.js` și `src/timeline.js` desenează efectul.
- `src/bridge.js` leagă pagina de extensie și arată rândul de sus de pe pagina apelului.
- `vendor/` și `models/` sunt biblioteca MediaPipe și modelele ei, puse în extensie ca să nu se descarce nimic.

Ce se întâmplă când ceva nu merge:

- **Cât ești în cadru**, o eroare a extensiei lasă cadrele să treacă neatinse.
- **Cât ești ascuns**, un cadru care nu s-a putut prelucra nu iese brut (te-ar arăta): se repetă ultima imagine desenată. Dacă prelucrarea nu-și revine în 3-4 secunde, extensia renunță și camera merge iar neatinsă, **cu tine în ea**. La fel dacă extensia e reîncărcată sau scoasă în timpul apelului (după o reîncărcare, extensia își revine singură în câteva secunde, cu tine în cadru). E o alegere: mai bine apari decât să rămâi cu imaginea înghețată într-un apel.
- Dacă prelucrarea dă erori cadru după cadru pe placa video, extensia încearcă o dată pe procesor. Dacă nici așa nu merge, se oprește, iar fereastra ei spune asta.

## Confidențialitate

- Extensia nu face cereri de rețea. Paginile ei, în care rulează MediaPipe, au o regulă de securitate care le interzice (`connect-src 'self'` în `manifest.json`), iar proba automată numără la fiecare rulare cererile pornite din ele (trebuie să fie zero). Cele două scripturi puse în pagina de apel (`hook.js`, `bridge.js`) nu conțin niciun apel de rețea; proba nu le poate deosebi de cererile paginii, deci pentru ele dovada e codul.
- Fotografia camerei goale stă doar în memoria paginii de apel, cât e deschisă. Nu se scrie pe disc și nu pleacă nicăieri.
- Pe disc, în setările extensiei, se scriu comutatoarele tale și, o dată pe secundă cât merge camera, starea fiecărei file (în cadru sau ascuns, dacă există fotografia, câte analize pe secundă, mărimea imaginii). Nicio imagine. Starea unei file se șterge când o închizi.
- Biblioteca MediaPipe e fixată la versiunea 0.10.35. Versiunile de la 1.0.0 în sus trimit la Google statistici de utilizare; `scripts/vendor.mjs` refuză să le pună în extensie.
- Permisiunile: `storage`, pentru cele de mai sus, și accesul la `meet.google.com`, `*.zoom.us` și adresele Teams, ca să poată sta între cameră și pagină. Pe Zoom și Teams scriptul extensiei se încarcă, dar lasă camera neatinsă cât comutatorul lor e oprit.

## Pentru cine lucrează la cod

Îți trebuie Node 22.2 sau mai nou.

```
npm install                 # uneltele de test; extensia însăși nu are nevoie de ele
npm test                    # testele de logică: gestul, stările, cronologia efectului, fotografia camerei goale, decuparea
npx playwright install chromium   # o singură dată, browserul pentru proba automată
npm run test:e2e            # proba de bază, într-un Chromium separat, cu cameră falsă
npm run test:dupa-meet      # luminile puse după prelucrarea paginii de apel, cu mărire și decupaj (în Google Chrome instalat)
npm run test:reincarcare    # reîncărcarea extensiei cu pagina de apel deschisă (în Google Chrome instalat)
npm run zip                 # face dist/dispari-din-cadru-<versiune>.zip
```

Probele automate nu pornesc camera reală și nu ating profilul tău de Chrome: folosesc un profil temporar și camera falsă a browserului. Pentru tot ce ține de omul ascuns au nevoie de un clip cu un om (`--video=<fișier .mjpeg>`) care începe cu două-trei secunde de cameră goală: de acolo ia extensia fotografia. Clipurile nu sunt în repo (`test/assets/` e lăsat în afara lui). Opțiunile probei de bază:

- `node test/e2e/run.mjs --chrome`: în Google Chrome instalat, în loc de Chromium;
- `--video=<fișier .mjpeg sau .y4m>`: clipul cu om; fără el rulează pe modelul de test al browserului și sare verificările care cer omul ascuns;
- `--marime=1920x1080`: mărimea cerută camerei (clipul trebuie să fie cel puțin atât);
- `--url=https://meet.google.com/<cale>`: aceeași probă pe o pagină reală, fără cont și fără clicuri;
- `--other-sites`: cu comutatorul pentru Zoom și Teams pornit, pentru o adresă de-a lor dată la `--url`;
- `--headed`: cu fereastră; `--software`: fără placa video.

Cadrele efectului se salvează în `test/e2e/.tmp/cadre/`.

`node test/e2e/dupa-meet.mjs --video=<clip>` încearcă luminile puse după prelucrarea paginii, pe o pagină locală care imită lanțul lui Meet, inclusiv cu mărire și decupaj (`--doar=decupat,miscat` rulează doar variantele numite; cu `--chromium`, în Chromium-ul Playwright); câte un cadru din fiecare variantă rămâne în `test/e2e/.tmp/dupa-meet/`.

Pentru o probă pe imagini reale:

- `node test/inregistreaza-clip.mjs` deschide o fereastră cu camera ta adevărată și te înregistrează 80 de secunde, cu indicații scrise mare (gestul, ieși din cadru, mișcă-te, înclină capacul). Clipul rămâne doar pe disc, în `test/assets/`.
- `node test/e2e/pe-clip.mjs --video=test/assets/clip-real.mjpeg` rulează extensia pe clipul acela și arată, pas cu pas, starea, fotografia camerei goale, rândul de pe pagină și cât seamănă imaginea ascunsă cu camera goală din clip.

`npm run build` verifică doar că extensia e completă. `node scripts/vendor.mjs` reface `vendor/` și `models/` din `node_modules` și de pe internet, cu suma de control a fiecărui model verificată; e nevoie de el doar dacă schimbi versiunea bibliotecii.

## Licențe

MediaPipe Tasks Vision și modelele din `extension/models/` sunt ale autorilor MediaPipe, sub Apache-2.0 (`extension/vendor/tasks-vision/LICENSE.txt`, `extension/vendor/NOTICE.txt`).
