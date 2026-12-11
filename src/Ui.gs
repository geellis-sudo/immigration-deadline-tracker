/**
 * Visa Tracker: the sidebar in the Visa Tracker spreadsheet.
 *
 * Nobody edits code or runs functions. Open the spreadsheet, choose
 * Visa Tracker > Open, click Start. The tracker sets itself up in preview
 * mode, then asks for the visa country, then the applicant. Nothing goes on
 * the calendar and no email is sent until someone clicks "Go live".
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Visa Tracker').addItem('Open panel', 'vtShowSidebar').addToUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ready = false;
  try { ready = !!vtSettings_().setupDone && vtSettings_().sheetId === ss.getId(); } catch (e) { /* not yet allowed */ }
  try { vtBuildWelcome_(ss); } catch (e) { /* view-only, or a template preview */ }
  if (ready) {
    try { vtShowSidebar(); return; } catch (e) { /* fall through to the hint */ }
  }
  var w = ss.getSheetByName(VT_WELCOME);
  if (w) ss.setActiveSheet(w);
  ss.toast('Click "Visa Tracker" in the menu bar at the top, then "Open panel". Or click the blue button on this page.',
           'Start here', 30);
}

var VT_WELCOME = 'Start here';

/** The first tab: what this file is, an arrow up to the menu, and a button
 *  that opens the panel. Built once; copies carry it with them. */
function vtBuildWelcome_(ss) {
  if (ss.getSheetByName(VT_WELCOME)) return;
  var sh = ss.insertSheet(VT_WELCOME, 0);
  var rows = [
    ['⬆  Click  "Visa Tracker"  in the menu bar at the very top (right of "Help"), then  "Open panel".  Or use the blue button below.'],
    [''],
    ['Visa Tracker'],
    ['Keeps track of work-visa deadlines. It reads only the emails in your Gmail that have "Visa" in the subject line, puts the deadlines on a calendar, and reminds you, more often as each deadline gets close. Nothing goes on your calendar and no email is sent until you click "Go live".'],
    [''],
    ['1.  Opened this from a link? If you see "Make a copy" or "Use template" at the top, click it first. You get your own private copy.'],
    ['2.  Click the blue button below. The panel opens on the right side of the screen.'],
    ['3.  The first time, Google asks for permission: click Continue, choose your Google account, then on "Google hasn\'t verified this app" click Advanced, then "Go to Visa Tracker", then Allow. Then click the blue button again.'],
    ['4.  In the panel: click Start, pick the visa country, click Add applicant, and when the timeline looks right, click Go live.'],
    [''], [''], [''], [''],
    ['Your applicants\' details are kept in tabs in this spreadsheet. Only you can see them unless you share this file.']
  ];
  sh.getRange(1, 1, rows.length, 1).setValues(rows).setWrap(true).setVerticalAlignment('middle');
  sh.setColumnWidth(1, 760);
  sh.setHiddenGridlines(true);
  sh.getRange('A1').setFontSize(14).setFontWeight('bold').setBackground('#fff4c2').setFontColor('#5c3d00');
  sh.setRowHeight(1, 54);
  sh.getRange('A3').setFontSize(24).setFontWeight('bold');
  sh.getRange('A4').setFontSize(12).setFontColor('#3c4043');
  sh.setRowHeight(4, 64);
  sh.getRange('A6:A9').setFontSize(13);
  [6, 7, 8, 9].forEach(function (r) { sh.setRowHeight(r, 44); });
  sh.setRowHeight(8, 60);
  sh.getRange('A14').setFontSize(10).setFontColor('#5f6368');
  var img = sh.insertImage(Utilities.newBlob(Utilities.base64Decode(VT_BUTTON_PNG), 'image/png', 'open.png'), 1, 11);
  img.assignScript('vtShowSidebar');
  var first = ss.getSheetByName('Sheet1');
  if (first && first.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(first);
  ss.setActiveSheet(sh);
}

var VT_BUTTON_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAjAAAABgCAYAAAAD4EixAAAWaUlEQVR42u3deWAU9aEH8O/M3rvZJJsQiFxBCYIit4ic4oUCXgilzwMVFCrWUlt7ePQ9fbVa7MPnwxIRURDUvlagPvB4HkgCQqhCAEUOOYQI4cyxSfY+ZvvHAmZ3Zjeb7MHu9vv5jwCbmd/85rff+V0DEBERERERERFRcgnxfkDnR08EWIxERETUFsdeKI4rg7TrPzO0EBER0fkMM236DwwuRERElA5BRmR4ISIionTQlqwhJvoDiYiIiJIdYsREfRARERFRqkKMyPBCREREmRZiRIYXIiIiyrQQIzK8EBERUaaFGJHhhYiIiDItxIgsFiIiIso0YmsJh4iIiOh8C88o7IEhIiKijMMAQ0RERJkbYDh8REREROmsZVZhDwwRERFlHAYYIiIiYoAhIiIiYoAhIiIiYoAhIiIiBhgiIiIiBhgiIiIiBhgiIiJigCEiIiJigCEiIiJigCEiIiIGGCIiIiIGGCIiIiIGGCIiImKAISIiImKAISIiIkogNYuAssnPrzPhNzfmhPxsy2EvbltQz8JhWRGvP2VRfWKAicKsFzC+nx4jemrQr6sGBSYRFqMAlxdocEioafBj80Evyr91Y1u1lwVGCbP43nxM6KcL+ZndHcCAp0/D6Q3E9BlrflaAISWakJ8ds/ox7NlaSIHsL8PKxzugpFCVsM+7d4kVa3e7WTmJ0gQDjAKDRsCc60yYPtIIs16Q/b1GBZj1KnQvUGF4Ty1+Oc6ELYe9mPuhDf/4zsMCTICaeZ1kP5uysAGbD/5rlO/KrU5ZgDHpBIzrq8PqHa5W/3/3ApUsvADAqm2uf4nwQkTZL+FzYApMmT2tpqRQhffmFGDOtSbF8BLJ0B4avPOgBT+92sRaRXH7bK8bdTZJ9vPJQ/Qx/f/bI/y7lVtdLFwiYoBR8v+PFOAPk8zolJt5QabILGLlbAsuuaB9HVMqEXhiYg5+dg1DDMXH54diT8tVvXUxPSRMGiQPMDu+9+LAKR8Ll4iyQsKHkHRqAdNHGnHnMAPe/ocTC9bZcbJJyojCeGVaHjrny8fM7e4AFpTb8cFXbhxp8MOoFTC4RIOHxhoxvKdW9u9/Mz4H2494sXE/h5Oo/VZWuTBjlDH0hhWBWwbq8cYmR8T/N6CbBqUd5bf2iqrQQDR/rR3z19qztvxG/LE24t89PzkXdw83yH5+8ZOnYHdzjI0oEyStm0SnFjBjlBGbn+iA399mRsc075G5/lIdrrxIHkbq7RJu/nM9Xlprx8HTPnh8AVgdEtbtcWPKwgYsr3TKC1UAnpiQw9pFcfnqiBf7Tsp7TG4fHH0YaZLC33v9AazezuEjIsoeSZ/Eq1MLuH+UEXdfacCbm50oK7fjVBr2yDw41qj489+924xvT0Tudv/31U0YdpEGvYvVsqfgEaVaVB4I7YWJttRMJQI/HmrAlMv16NVRDZNOwIlGCeu/9eDVDXYcqvW3eh4mnYBJg/UYXarFZV00KMwRYdAIaHBIqK7z4/P9HvzlCyeOWaN/VmtL4m4eoMedwwy4tLMaeQYBdbYAqqo9WLLR2e6JzPOm5uKOKwyReyRmW2Q/W7PDhdlvNcb8O+I97kSVb8y9MFtdeGJi6HUYUqJBSaEK1XXy36ESgVsHygPM2j0eNDikNl3j8Pv4tkF6XHuJFhd3UqM4TwWDVoDTE0C9XUKdTcJ3p/345pgXXx7y4psaL/xht/nVfbR46wGL4nkGAoDTG4DNFcDhOj92HfPio2/cadWLGa28dGoB04YbcNsgPXp0UMFiFPHRN27c/4Y16eetUQkY30+Hsb21GNBNg45mEbl6Ec1uCSebJBw85cdne9xYt9eN081tb3s1KgGv3pOHcX1DJ5X7JOCXf2vEqrCevVS0QdHKO1HXNJ72ONHXPNntcarbtYwJMC0bwAdGGzFtuAHLNzvx8jo7TjWnR5DJ0Qm4vIe89+Vogx9rvor+1OrzA4s3ODBvaq7s78b2lgeYSApzRLx+Xz6G9ghdOVJSqMI9Iwy4Y5geT/69GW9/4Yz4GdOGG/DkRLPi5OMis4gis4jLe2jw8DVGlK1z4IVPbG1ekWLWCyi7Kw/XXhLamBXnCZjYX4+J/fWY+6ENf16XXkMTiTjuVJRvuFXbnHhsQg5EQd7L8j+fyo91VKkWHc2iQhBytvsYLu2sxhsz8tFFYXjVrBdg1qtQUqjC4BINpiAYnh56qzGm1VJnCQJg1AowagV0zBVxxYUaTB9pxLZqLx58sxE1adZwtnRBngrL7s9H385q2Tkl+7xvG6TH07eYUaRwzS1GERajiD7Fakzsr8P277246aX6Nrfbr92bh2vC7huXN4CZyxuxbo875fdIPOUdq0S0x6mo65nariVKysd1dGoBM0cHh5Yi3XipNvRCDdQKh1Gx14NADBfqs73Ke0MoDUkplwmwdLr8Zgl/CvrTj3IVJ2cCwPNTcjF3cm5MK6c0KgGPXG9C2V15bbrptargcYbfLOF+Oz4Hwy7UIl0k4rhTUb5KTjRKik9mkYaRbh8s78Gqt0tYu6d9+5do1QKWTlcOL6kwuESDFbMt0GsEpCOdGlgyPU/2ZQoAQpLP+6mbzSi7Ky9pbaheI+CNGfmy8NLolPDjRQ2y8JKKeyRZ5Z3o9jgVdT2T27WM64FRujlmjjnTI1PpxMsV9nZ1byZCca5y47z3RGwrNk41SbA6JOQbxbAnhdgalv5dgzfK/LV2LKt0wOoIYHCJBnMnm2WTMf84ORcb9ntCltg+MDo4RBfulQoHlmx04LRNwtAeGsybmovuBT+c6y0D9fj6qA8LK2LrLRnQLXici9Y78NrnDtTbJUwapMfcyblQq0KfMGaMMuCLQ23r/v/VO0341TtNABK7D0y8x52q8o1kZZUTYy4ObYB6FqkxoJsGXx3xhtxTN/aTN2ard7jga2cHxuheWnS1hN4fWw978Z/vNWPfCR+8fqA4T8SQEg3G9dXhxst00KiUWze/BGz/3ouKbz3YfNCD080S6u3Be0etEtApV8TY3jo8PiEnpEEtKVTh7isNeO1zR9oFmLP3bqQn7WSd993DDZh1lXzY+8ApH174xI7KAx40OgPoahExoZ8es682tum8TDoBy2bkyxYpnGyScOerDbK2MVX3SCzlnahr2t72OFV1PdPbtYzsgVEKMrOuCvbIPHXz+emRsURYltrojD1QWR3yrpq27Imz+HMH/vSRDSebJLh9AWw+6MGdr1rhCtt11awXcO8IQ8ifHx0nnzC8vNKJZ95vRo3VD48vgE0HPJix1CrrUXrkepMseEXzty1O/P69Zhyz+uHyBvC/XzoVb7ahadQDE89xp7p8lXz4tVtxZUz4ZN0b+uqQo5O34ivi2PtFaSfb5z+yYVu1FzZ3AG5fANV1fvx9mwsPvtmIIc/UYvEGB9w++fFu2OfBTS/VY97HNmw64MG+kz7U2iT4pOCQRHWdH8sqHXhlvbxhvLqPDuls0wEPbi9rQOnjpzDo96cx+63Gc0vWE33eOToBj42X18ldx3yYOL8ea3a4UGuT4PUHcKjWj7JyO8Y8X4dNMQ5nm/UC3p5pkYWXQ7V+3LqgXhZezsc9Eq28E6G97XGq63omt2sZ3QMTznAmyEwbcaZHptyOWltqemQiBfdAG8b5lNJ/W4YJF1XIK12N1Y8PvnbLNi8b11eH//7Efq6y5xpCf7kUAP70kU32eXuO+7DxgAeje2lDGsNbB+qxrDK2p9sFCmOpO2vkr1EozEmvVWftPe5Ul68SpzeAD752YerQ0Iby1oF6PPNe87nJskrDSvtP+kJ6adrKphCcxvXV4ctDHsVenTqbhKfXNEf9zGEXajG+vw79u6rRo1ANs16AQSNEfYLuaknfVYwb93tw1+IG+KQfrteaHS6s2ZGc8x7bRweLwpfH795tUrxeQHAY8Y8f2loPLzoBf51lwcDuGtm9ctdiq+Lmiqm+R2It73i0tz1OdV3P5HYtqwJMyyDzk6uMuGeEAcs2BYeW6pIcZOrtyp+f14aEmWeQ18gGe2zHXWP143ijch9/VbVXdsNcekFwzo5PguI47e5jPtmKk7P2nfSFVEQAGFmqwbLK2Mrpu9Py42xyyRtNtYhzx3i+xXPcqSzfaFZUyQNMR7OIUaVarN/nQYEp2CUdbmVVfEunNx/0wC8FVzedNXO0EVMv12NXjQ+H6vw4XOvH/pM+bP/eG/WhozBHxMK78zCytO29cyZdes6BAYBn3m+OWs8Tfd5XXCivk7U2CV8eiv99bH0UNvGsPODB9KXWiOEo1fdIa+Udr3ja41TW9Wxo17IuwLQMMg+OPRNkKh1YWOFIWpA50aRcWS8pjq14OppFxe60E42xHW+0uT+1NuWlsvlGEbU2SXHI7bIuasU5JJF0j/GFd5Fmx/v86b3xVzzHncrybS1IHG3wy+aj3D7YgPX7PLh5gD5k3PvsE9WqOAPMkXo/XvrMjl9cbwoL7CJGlGoxojT03391xIslmxxYVeUK6cFUicDbM/PRr4umXcchID0DTK1Nwjc1kYcuknHeSqvMjtQnZ5WWXwKefLc5YnhJ9T3SWnknQjztcSrreja0a1kbYM4yagVMGWLA4To/3trsTMrv2HrYK3vKBICxfbQQhNaHkiLNAo95P5Q4vv8T0axbYuxpckV4wAuk+cal8Rx3Kss3ahUJAH+vcmHOdaFB4sZ+OhhWCYrvSNp0wBPxSbIt5n1sw86jXswcY8Swi7SyJd0tDeimwfx/y0P/rhr8x//9MJQ0vp9esUFfvcOFsnV2fHfaf+4t29OGGzB3ci4yQU1D9PLN9PNWicBfZuVj8ssNivsOpfoeaa28EyLO9ixV1zwb2rWsDjC1Ngkvl9uxvNJ57oInQ7MrgK3VHtlSs64WFW7qr8d7UfaCUYvB2dxKKr6NLcAURdmluEOOSvGpyHqmqy8Re+moRQGkLJ3Kd0WVUxZgcnTB1XxKb56OZ++XcB/vcuPjXW6Y9QIGdNOgZ5Ea3QtU6NlRhaE9NLIeyBkjjViy0YHDZzb7Gq3Qlb7nuA8Pv90o21PCkkEvhPW08n2ajPNWqpPdChLzNHyk3g+DVkCHFnMmLshTYdVDloghJpX3iCcF+SWe9jhT6nq2fG+kZYCptUlYWGHHsk3JDS4tLapwKK6Vf3aSGXuO+yLOcH/6VrPiuPHOGm/Ms/675KtQnCcqDjkpfTHtPu49N5a59bAXM0bJf/eNL9aD4pdO5fvdaT+2VXsxOKxOKK0msLsD+HCnO+HH0OwKYON+T8jeNDq1gHd/ajm3rBMITmq/vIfmXIApVOiy3nnUq7gh1vCLtFlTf5Jx3lsOeXH/qPAvVhFDe2iw5XB882BONEl4fFUTVj1kQZ4hNMSsnG3BlIXyEJNtbVA87XGm1PVsuWZp9ahTZ5Pwh/dtuPLZWrxS4UhZeAGAT3a7FW/+whwR788pwM+uMeHCDipo1QLyDCKu7qPFOw9aMH2kvPclEACe+8DWpt8/a4xJ8Uaa2F8+PPXJrh++mNbtdaM5bNJWvy4ajO3d+o0xqLsGb8zIl82rSAcur9Ky9NQn/nQr3xVV8l4VtcLHf7jTBYcn/vunb2c15k3NRXGUPY3cvoDiO5tabsjVrLAlQU+FF06OKNXKJgtmsmScd/led8gT/1nPTDJHnABq1guyregj2XPchzsXyyftds4PhpjwpfXZ2Aa1tz3OlLqeLdcsLQJMnU3Csx/YcOVztVhYYU9pcGkZOmYttyqmbrNewGMTcrDxsQ44NLcjdj9ThLcesEScYf5fH9uwYZ+njTeMEb+6IQcdc0Vo1QKG99Ti7Zn5sl0Zm12BkBdINrsCeOETeVh6/b58PD4hB307q5FnEKFRBbetHt1Li1+OM6H814V4f04Brr9Ulza7KrakNCnxnuFGdCtQyeYqJfULKM3Kd/V2Nzy+1u+PePZ+CQ1HAu64woAvnizCkun5uOMKA3oXB5eDqlVAp1wR94ww4BaF9y8dPPXDNfxCYYXMkBINfntjDorMIkw6AVOG6LHkvvy0rI/tlYzztrkDeF5huWu/Lhq8P6cANw3Qo8AUrJMlhSrcP8qIDb/pINsMMZod33txz2tWWVusFGKysQ1qb3ucKXU9W67ZeR1CqrdLeKXCgaWbHAl5WozXqSYJUxbW4/X78mUvZ4yFFAhOeJy/tm07FH591AufH/jF9SbZao9wj69qki1VXbzBgYs7qXHnMEPI0+/D15jw8DWmjGz4y/d60KtT6DUY1UuLfzzRIeRnE+bXx7XPSSzSqXwbnRI+3e1RfBI8q8bqR+XBxL4EUS0GN8q7oa8u5jrdchL7u9tceOQ6k2yuxpzrTCHzety+AP62xYkfDzVkRYBJ1nkvr3SiZ5FaNv/u4k5qLJqWF7FetC18BTcxWzYjH1q1IAsxLYeTsqkNirc9zpS6ng3X7Lz0wJzdVOnK52pRVm5Pi/By1qFaP256qR5l5faoSwfDVVV7MfWVhjaHl2BFBqYvtaKqOvIXsdcfwG9XNuHd7cpP1r9e0YTHVjWhyRlANigrtydtaWh7pFP5rqyKPjk3fAlzqm097MX0sN073b4A7ltqxckob6JvdgXwk+WN2P69F9kimef91Opm/PyvjUndJ2vDPg9mLW+UbVrYOV+FFWE9MdnSBsXbHmdSXc/0a5bSHpgGh4RFFQ4s2eRQ3Bo9XTg8ATz3gQ0L1tkx/jI9RpRq0b+rGgUmEfkGES5fAFaHhCP1fnzxnRfl37qxNc7Jc7U2CbeX1eOOYQZMHmJAaUcVjNrg69s37PNg0fror28HgDc3O7Fyqws3D9RjdK/gMQe7LEW4vAE0OiU0OgI41Sxh1zEvvjriw86j3rQKCi3L44YX6zFzjBFX99GiZ1Hwdfbnc+J7upTvur1u1NmkiLsdr0zQ8NHZp9HRz9diUHcNBnbT4JIL1OiQI8Jy5l6QAgE0uwI40uDH10d8+OgbF9ZHGD7de9yHa+fVYdYYI8ZdpkOPQhX8EnC80Y/P9niwZKMDRxv8mDY8O3pfUnHeK7e6sGaHGxP66TC2txb9u2rQKVdEjl6EzSXhZJOEg6f9WLfH3e4Xen66242H/9KIsrvyQoZvu5wJMT9q0ROTLW1QvO1xJtX1TL5m574OOj96IiGJYsdTRbJNcjIluKTCz68zySbTbTnsxW0LuGqIiIjtMbXm2AvFQtJ7YKwOCYvWB99safsXDy5ERESUOEkJMFaHhEUbHFjyOYMLERERZUCAefFTO1ZVORlciIiIKHMCzPl+vTYRERFlP5FFQERERJkm4auQiIiIiJLl7Cok9sAQERFRxmGAISIiIgYYIiIiIgYYIiIiIgYYIiIiYoAhIiIiYoAhIiIiYoAhIiIiBhgiIiIiBhgiIiIiBhgiIiJigCEiIiJigCEiIiJigCEiIiIGGCIiIiIGGCIiIiIGGCIiImKAAXDshWKBxUFERETpqmVWYQ8MERERZRwGGCIiIsrsAMNhJCIiIkpH4RmFPTBERESUccTWEg4RERHR+aSUTcRY/yERERFROoSXiAGGIYaIiIjSNbxEDTAMMURERJSO4aXVAMMQQ0REROkWXmIKMAwxRERElE7hJeYAwxBDRERE6RJeAKBdoaTzoycCLGYiIiJKdXCJK8AwzBAREVGqQwsREREREREREaXSPwETpo5s/+DkVAAAAABJRU5ErkJggg==';

function vtShowSidebar() {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(VT_SIDEBAR_HTML).setTitle('Visa Tracker'));
}

function vtSettings_() {
  var raw = vtProps_().getProperty('vt:settings');
  return raw ? JSON.parse(raw) : {};
}

function vtSaveSettings_(patch) {
  var st = vtSettings_();
  Object.keys(patch).forEach(function (k) { st[k] = patch[k]; });
  vtProps_().setProperty('vt:settings', JSON.stringify(st));
  vtApplySettings_();
  return st;
}

/**
 * A copy made with "Make a copy" may carry the original's script storage.
 * If this spreadsheet is not the one the tracker was set up in, start clean,
 * so nobody inherits another person's matters or settings.
 */
function vtFreshCopyCheck_() {
  var st = vtSettings_();
  var here = SpreadsheetApp.getActiveSpreadsheet().getId();
  if (st.sheetId && st.sheetId !== here) {
    vtProps_().getKeys().forEach(function (k) { if (k.indexOf('vt:') === 0) vtProps_().deleteProperty(k); });
    vtApplySettings_();
  }
}

/** Everything the sidebar shows. */
function vtUiState() {
  vtFreshCopyCheck_();
  var st = vtSettings_();
  var today = vtToIso_(new Date());
  var country = (st.ENABLED_COUNTRIES || [])[0] || '';
  var out = {
    setupDone: !!st.setupDone, live: st.DRY_RUN === false, paused: !!st.paused,
    country: country, me: Session.getEffectiveUser().getEmail(),
    countries: vtAvailableCountries_().map(function (n) {
      var r = vtCountryRules_(n);
      return { name: n, approved: vtRulesApproved_(r),
               routes: Object.keys(r.routes).map(function (id) { return { id: id, label: r.routes[id] }; }) };
    }),
    matters: []
  };
  if (!country) return out;
  var rules = vtCountryRules_(country);
  out.approved = vtRulesApproved_(rules);
  vtForEachMatter_(function (r, m) {
    if (m.country !== country) return;
    var plan = vtBuildPlan_(r, m);
    var info = vtArrivalInfo_(m);
    out.matters.push({
      key: m.key, applicant: m.applicant || m.key, route: m.route, start: m.targetStart, end: m.targetEnd,
      refs: m.refs || [], flight: m.flight || null, arrival: info,
      emails: m.contactEmails || [],
      reminders: vtDigestLines_(r, m, plan, today).map(function (l) { return l.split('\n')[0].replace(/^- \[[^\]]+\] /, ''); }),
      items: plan.filter(function (it) { return it.status === 'open'; }).slice(0, 40).map(function (it) {
        return { id: it.id, title: it.title, due: it.due, critical: !!it.critical, basis: it.basis || '', source: it.source };
      })
    });
  });
  return out;
}

/** Start: one click sets everything up, in preview mode. */
function vtUiStart() {
  vtFreshCopyCheck_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var nm = ss.getName().replace(/^Copy of /, '').replace(/\s*\(.*make a copy.*\)\s*$/i, '');
  if (nm !== ss.getName()) ss.rename(nm);
  vtSaveSettings_({ setupDone: true, sheetId: SpreadsheetApp.getActiveSpreadsheet().getId(), DRY_RUN: true, SEND_DIGEST: true, SEND_RECIPIENT_UPDATES: true,
                    ENABLED_COUNTRIES: vtSettings_().ENABLED_COUNTRIES || [] });
  installTriggers();
  return vtUiState();
}

function vtUiSetCountry(name) {
  if (vtAvailableCountries_().indexOf(name) === -1) throw new Error('No rule set for ' + name + ' yet.');
  vtSaveSettings_({ ENABLED_COUNTRIES: [name] });
  return vtUiState();
}

/**
 * Saves an applicant (new or edited). f = { applicant, reference, route,
 * start, end, flightNumber, flightArrival, actualArrival, emails: [..] }.
 * What is typed here counts as approved; the applicant tab holds the rest.
 */
function vtUiSaveApplicant(f) {
  var country = (vtSettings_().ENABLED_COUNTRIES || [])[0];
  if (!country) throw new Error('Choose the visa country first.');
  var name = String(f.applicant || '').trim();
  if (!name) throw new Error('Enter the applicant\'s name.');
  var iso = function (v) { v = String(v || '').trim(); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Dates as YYYY-MM-DD.'); return v || null; };
  var emails = (f.emails || []).map(function (e) { return String(e || '').trim(); }).filter(Boolean);
  emails.forEach(function (e) { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('Not an email address: ' + e); });

  var idx = vtLoadIndex_();
  var m = vtLoadMatter_(country, name) || vtNewMatter_(name, country);
  if (!m.created) m.created = new Date().toISOString();
  m.manual = true; m.applicant = name;
  if (f.route) m.route = f.route;
  m.targetStart = iso(f.start) || m.targetStart;
  m.targetEnd = iso(f.end) || m.targetEnd;
  var ref = String(f.reference || '').trim();
  if (ref && m.refs.indexOf(ref) === -1) m.refs.push(ref);
  m.contactEmails = emails;

  var sh = vtCreateProfileTab_(SpreadsheetApp.getActiveSpreadsheet(), name);
  var vals = { route: m.route || '', case_reference: ref, assignment_start: m.targetStart || '', assignment_end: m.targetEnd || '',
               flight_number: f.flightNumber || '', flight_arrival_date: iso(f.flightArrival) || '',
               actual_arrival_date: iso(f.actualArrival) || '' };
  for (var i = 1; i <= 3; i++) vals['contact_' + i + '_email'] = emails[i - 1] || '';
  vtSetProfileValues_(sh, vals);
  m.profile = name;
  vtApplyTravel_(m, vtProfileFor_(m), vtToIso_(new Date()));
  vtSaveMatter_(m, idx);
  vtSaveIndex_(idx);
  return vtUiState();
}

/** Reads the visa emails now and returns the refreshed state. */
function vtUiRefresh() {
  scanEmail();
  return vtUiState();
}

/** Go live: calendar entries and the morning email start. */
function vtUiGoLive() {
  var country = (vtSettings_().ENABLED_COUNTRIES || [])[0];
  if (!country) throw new Error('Choose the visa country first.');
  if (!vtRulesApproved_(vtCountryRules_(country))) throw new Error(country + '\'s steps are waiting for counsel\'s approval.');
  vtSaveSettings_({ DRY_RUN: false, paused: false });
  installTriggers();
  runAll();
  return vtUiState();
}

function vtUiPause(pause) {
  vtSaveSettings_({ paused: !!pause });
  if (pause) removeTriggers(); else installTriggers();
  return vtUiState();
}

function vtUiMarkDone(key, itemId) {
  markDone((vtSettings_().ENABLED_COUNTRIES || [])[0], key, itemId);
  if (CONFIG.DRY_RUN === false) syncCalendar();
  return vtUiState();
}

function vtUiConfirmArrival(key, iso) {
  confirmArrival((vtSettings_().ENABLED_COUNTRIES || [])[0], key, iso);
  if (CONFIG.DRY_RUN === false) syncCalendar();
  return vtUiState();
}

var VT_SIDEBAR_HTML = [
'<!DOCTYPE html><html><head><base target="_top"><style>',
'body{font:13px/1.45 Arial,sans-serif;color:#202124;margin:12px}',
'h2{font-size:15px;margin:14px 0 6px} .muted{color:#5f6368} .box{border:1px solid #dadce0;border-radius:8px;padding:10px;margin:8px 0}',
'button{background:#1a73e8;color:#fff;border:0;border-radius:4px;padding:7px 12px;cursor:pointer;margin:4px 4px 4px 0}',
'button.sec{background:#fff;color:#1a73e8;border:1px solid #dadce0} button.small{padding:3px 8px;font-size:12px}',
'label{display:block;margin-top:6px;font-size:12px;color:#5f6368} input,select{width:100%;box-sizing:border-box;padding:5px;border:1px solid #dadce0;border-radius:4px}',
'.crit{color:#b3261e;font-weight:bold} .badge{display:inline-block;padding:1px 6px;border-radius:10px;font-size:11px;font-weight:bold}',
'.prev{background:#fef7e0;color:#8a5a00} .live{background:#e6f4ea;color:#137333} .item{padding:5px 0;border-bottom:1px solid #f1f3f4}',
'#msg{margin:8px 0;color:#b3261e} #busy{display:none;color:#5f6368}',
'</style></head><body>',
'<div id="busy">Working...</div><div id="msg"></div><div id="app">Loading...</div>',
'<script>',
'var S=null;',
'function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;"}[c];});}',
'function call(fn){var a=[].slice.call(arguments,1);document.getElementById("busy").style.display="block";document.getElementById("msg").textContent="";',
'  var r=google.script.run.withSuccessHandler(function(s){document.getElementById("busy").style.display="none";S=s;draw();})',
'   .withFailureHandler(function(e){document.getElementById("busy").style.display="none";document.getElementById("msg").textContent=e.message||e;});',
'  r[fn].apply(r,a);}',
'function v(id){var e=document.getElementById(id);return e?e.value:"";}',
'function draw(){var h="";',
' if(!S.setupDone){h+="<h2>Welcome</h2><p>Click Start. The tracker sets itself up: it reads only emails with <b>Visa</b> in the subject, and nothing goes on your calendar or out by email until you click Go live.</p><button onclick=\\"call(\'vtUiStart\')\\">Start</button>";}',
' else if(!S.country){h+="<h2>Which country is the visa for?</h2><p class=muted>Set up. Waiting for your visa country.</p><select id=c>";',
'  S.countries.forEach(function(c){h+="<option>"+esc(c.name)+"</option>";});',
'  h+="</select><button onclick=\\"call(\'vtUiSetCountry\',v(\'c\'))\\">Continue</button><p class=muted>Country not listed? Ask Claude to research it; it is added after counsel approves the steps.</p>";}',
' else{var c=S.countries.filter(function(x){return x.name==S.country;})[0]||{routes:[]};',
'  h+="<div>"+esc(S.country)+" &nbsp;<span class=\\"badge "+(S.live?"live\\">LIVE":"prev\\">PREVIEW")+"</span>"+(S.paused?" <span class=badge>PAUSED</span>":"")+"</div>";',
'  if(!S.approved)h+="<p class=crit>The steps for "+esc(S.country)+" are waiting for counsel\'s approval. Preview only.</p>";',
'  S.matters.forEach(function(m,mi){h+="<div class=box><b>"+esc(m.applicant)+"</b>"+(m.refs.length?" <span class=muted>"+esc(m.refs.join(", "))+"</span>":"");',
'   if(m.arrival)h+="<div class=muted>Arrival: "+esc(m.arrival.date)+(m.arrival.confirmed?" (confirmed)":" (planned)")+"</div>";',
'   h+="<h2>Today</h2>"+(m.reminders.length?m.reminders.map(function(r){return "<div class=item"+(/CRITICAL/.test(r)?" style=\'color:#b3261e\'":"")+">"+esc(r)+"</div>";}).join(""):"<div class=muted>Nothing needs attention today.</div>");',
'   h+="<h2>Open items</h2>";m.items.forEach(function(it,ii){h+="<div class=item>"+esc(it.due)+" "+(it.critical?"<span class=crit>CRITICAL</span> ":"")+esc(it.title)+(it.basis?"<div class=muted>"+esc(it.basis)+"</div>":"")+(it.id=="confirm_arrival"?"":"<br><button class=\\"sec small\\" onclick=\\"call(\'vtUiMarkDone\',S.matters["+mi+"].key,S.matters["+mi+"].items["+ii+"].id)\\">Done</button>")+"</div>";});',
'   h+="<h2>Landed?</h2><input id=\\"aa_"+mi+"\\" type=date><button class=sec onclick=\\"call(\'vtUiConfirmArrival\',S.matters["+mi+"].key,v(\'aa_"+mi+"\'))\\">Confirm actual arrival</button>";',
'   h+="<button class=sec onclick=\\"edit("+mi+")\\">Edit applicant, dates or flight</button></div>";});',
'  h+="<div id=form></div>";',
'  if(!S.matters.length){h+="<p class=muted>Add the applicant to see the full timeline. You can also just wait: the plan builds itself from the visa emails.</p>";}',
'  h+="<button onclick=\\"edit(null)\\">Add applicant</button><button class=sec onclick=\\"call(\'vtUiRefresh\')\\">Check emails now</button>";',
'  if(!S.live)h+="<h2>Ready?</h2><p class=muted>Go live puts the dates on a Visa Tracker calendar and emails "+esc(S.me)+" each morning when something needs attention.</p><button onclick=\\"call(\'vtUiGoLive\')\\">Go live</button>";',
'  else h+="<p><button class=sec onclick=\\"call(\'vtUiPause\',"+(!S.paused)+")\\">"+(S.paused?"Resume":"Pause")+" reminders</button></p>";',
' }',
' document.getElementById("app").innerHTML=h;}',
'function edit(mi){var key=mi===null?null:S.matters[mi].key;var m=mi===null?{emails:[],flight:null}:S.matters[mi];',
' var c=S.countries.filter(function(x){return x.name==S.country;})[0]||{routes:[]};',
' var f=function(id,lab,val,t){return "<label>"+lab+"</label><input id="+id+" type="+(t||"text")+" value=\\""+esc(val||"")+"\\">";};',
' var h="<div class=box><h2>"+(key?"Edit ":"New ")+"applicant</h2>"+f("ap","Applicant name",m.applicant)+f("rf","Authority reference (if known)",(m.refs||[])[0]);',
' if(key)h=h.replace("id=ap ","id=ap readonly ");',
' h+="<label>Permit route (if known)</label><select id=rt><option value=\\"\\">Not sure yet</option>"+c.routes.map(function(r){return "<option value=\\""+esc(r.id)+"\\""+(m.route==r.id?" selected":"")+">"+esc(r.label)+"</option>";}).join("")+"</select>";',
' h+=f("st","First work day",m.start,"date")+f("en","Assignment end",m.end,"date")+f("fn","Flight number",m.flight&&m.flight.number)+f("fa","Flight arrival date",m.flight&&m.flight.arrival,"date");',
' h+="<label>Send updates to (email addresses, e.g. HR at the employer)</label>"+[0,1,2].map(function(i){return "<input id=e"+i+" type=email value=\\""+esc(m.emails[i]||"")+"\\" style=\\"margin-top:4px\\">";}).join("");',
' h+="<button onclick=\\"save()\\">Save</button><button class=sec onclick=\\"draw()\\">Cancel</button></div>";',
' document.getElementById("form").innerHTML=h;document.getElementById("ap").focus();}',
'function save(){call("vtUiSaveApplicant",{applicant:v("ap"),reference:v("rf"),route:v("rt"),start:v("st"),end:v("en"),flightNumber:v("fn"),flightArrival:v("fa"),emails:[v("e0"),v("e1"),v("e2")]});}',
'google.script.run.withSuccessHandler(function(s){S=s;draw();}).withFailureHandler(function(e){document.getElementById("app").textContent=e.message||e;}).vtUiState();',
'</script></body></html>'
].join('\n');
