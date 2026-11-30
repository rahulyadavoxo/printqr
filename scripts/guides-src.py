#!/usr/bin/env python3
"""Builds the static guide pages in public/guides/ (plain HTML, no app code).
Run: python3 scripts/guides-src.py   (re-run after editing the text below)."""
import html, os

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'guides')
SITE = 'https://print.receipto.in'
UPDATED = '1 December 2026'

GUIDES = [
  dict(slug='qr-printing-for-cyber-cafe',
    title='How to set up QR code printing at your cyber cafe or print shop',
    desc='A step-by-step guide for cyber cafe and print shop owners: take print files from customers by QR code instead of WhatsApp, email or pen drives.',
    body='''
<p>Most print shops in India still take files the same way: the customer sends a PDF on WhatsApp, emails it, or hands over a pen drive. It works, but it is slow at the counter, it fills the shop computer with strangers' documents, and pen drives are the most common way viruses reach a shop PC. A QR code at the counter fixes all three problems.</p>
<h2>What QR printing means</h2>
<p>You put one printed QR code on your counter. A customer scans it with their phone camera, picks the files from their phone, chooses black and white or colour, single or double side and the number of copies, and sends the order. The order appears on your shop screen with a token number. You print it and call out the token. Nobody exchanges phone numbers and nothing is plugged into your computer.</p>
<h2>Step 1: Make your shop page</h2>
<ol>
<li>Sign up on <a href="/login">print.receipto.in</a> with your email or mobile number.</li>
<li>Enter the shop name, address and phone number customers see.</li>
<li>Set your rates: black and white per page, colour per page, and any extra for double side. The customer sees the total before sending, so there is no argument at the counter later.</li>
</ol>
<h2>Step 2: Print and place the QR code</h2>
<p>Download the QR poster and print it on A4. Stick it where the queue forms, at eye level, not flat on the counter where it gets covered by papers. A second copy near the entrance helps on busy days such as form-filling deadlines and exam results, because customers can send files while they wait outside.</p>
<h2>Step 3: Keep the order screen open</h2>
<p>Keep the dashboard open on the shop computer, or install the Android or Windows app so new orders ring even when the window is in the background. Each order shows the files, pages, print options, price and token number.</p>
<h2>Step 4: Tell customers how it works</h2>
<p>For the first week, say one line to every customer: "Scan this, send the file, and tell me your token." Regular customers learn it in one visit. Students learn it fastest, and they bring the most PDFs.</p>
<h2>Tips from busy counters</h2>
<ul>
<li>Print orders in token order. Customers trust the system when they see it is fair.</li>
<li>Mark an order ready as soon as it is printed, so the customer's status page updates and they walk to the counter.</li>
<li>If you have two counters or two printers, give each its own QR so orders do not mix.</li>
<li>Keep your rates up to date. A wrong price on screen is worse than no price.</li>
</ul>
<h2>Is it safe for customers?</h2>
<p>Files go straight to your shop, not through a chat app, and they are deleted automatically after a few hours. See <a href="/guides/customer-file-privacy">how to keep customer files private</a> for more.</p>
'''),
  dict(slug='print-pdf-from-phone',
    title='How to print a PDF from your phone at a print shop (without WhatsApp)',
    desc='A simple guide for customers: send a PDF, photo or Word file from your phone to a print shop, see the price first, and collect it with a token number.',
    body='''
<p>You have a PDF on your phone, an admit card, a form, notes or a resume, and you need it on paper. Sending it on WhatsApp to the shop owner's personal number is the usual way, but it means your document sits in a stranger's chat forever. If the shop has a QR code at the counter, there is a cleaner way.</p>
<h2>Before you go</h2>
<ul>
<li>Download the file to your phone first. A file that is only a link in Gmail or Google Drive will not show up in the file picker if you lose signal at the shop.</li>
<li>Check the file opens and the pages look right. If it is a scanned photo, make sure the whole page is in frame and not blurred.</li>
<li>If you only need some pages, note the page numbers.</li>
</ul>
<h2>At the shop</h2>
<ol>
<li>Open your phone camera and point it at the QR code on the counter. Tap the link that appears. No app is needed.</li>
<li>Tap to add files and choose your PDF, photo or Word file.</li>
<li>For a PDF with many pages, tick only the pages you want. See <a href="/guides/print-selected-pdf-pages">how to print only some pages</a>.</li>
<li>Choose black and white or colour, single or double side, and the number of copies.</li>
<li>Check the price shown on the screen, then send.</li>
<li>You get a token number and a status page. Keep it open, and collect your print when it says ready.</li>
</ol>
<h2>Common problems</h2>
<p><b>The file is not in the list.</b> Look in the Downloads folder, or open the file in its own app and use Share to save it to your phone first.</p>
<p><b>The photo prints dark.</b> Photos of paper taken at night print grey. Take the photo in daylight, hold the phone straight above the page, or use a scanner app.</p>
<p><b>The price is more than expected.</b> Check the page count and copies. A 40-page PDF where you only needed the first page is the usual reason.</p>
<h2>What happens to my file?</h2>
<p>It goes only to that shop and is deleted automatically after a few hours. You do not share your phone number with the shop.</p>
'''),
  dict(slug='print-selected-pdf-pages',
    title='How to print only selected pages of a PDF',
    desc='Print just the pages you need from a long PDF: page ranges explained, odd and even pages, and how to pick pages on your phone before sending to the print shop.',
    body='''
<p>A college notice is 30 pages but you need page 4. An exam form PDF has instructions you have already read. Printing every page wastes money and paper. Here is how to print only what you need.</p>
<h2>Picking pages on your phone</h2>
<p>When you send a PDF to a shop by QR code on print.receipto.in, a page picker opens with a small picture of every page. Untick the pages you do not want, or untick "All" and tick only the ones you need. Only the chosen pages are sent, and the price is worked out from them.</p>
<h2>Page ranges, if you are typing them</h2>
<p>Most printing software accepts the same format:</p>
<ul>
<li><b>3</b> means only page 3.</li>
<li><b>1-5</b> means pages 1 to 5.</li>
<li><b>1, 3, 7</b> means those three pages.</li>
<li><b>2-4, 9</b> means pages 2, 3, 4 and 9.</li>
</ul>
<p>The number is the page's position in the file, not the number printed in the corner. If a book PDF starts with a cover and a contents page, "page 1" of chapter one may be the third page of the file. Always go by the preview.</p>
<h2>Double-sided printing</h2>
<p>If you choose double side, an odd number of pages leaves the last sheet blank on the back. That is normal. If you want each section to start on a fresh sheet, ask the shop.</p>
<h2>Saving a smaller PDF yourself</h2>
<p>On Android, open the PDF, choose Print, select "Save as PDF" as the printer and set the pages. On a computer, the same works from Chrome's print window. You get a new file with just those pages that you can keep for later.</p>
'''),
  dict(slug='passport-photo-printing',
    title='Passport size photo printing: sizes and tips for print shops',
    desc='Common passport and visa photo sizes, how many fit on a 4x6 sheet, and tips for print shops to print photo sheets that get accepted.',
    body='''
<p>Passport size photos are one of the most frequent small jobs at a print shop, and one of the most frequently redone, usually because the size, background or face position was wrong. A few checks save a reprint.</p>
<h2>Common sizes</h2>
<ul>
<li><b>Indian passport:</b> 35 mm wide by 45 mm high (4.5 cm x 3.5 cm), white background.</li>
<li><b>Most exam and job forms in India:</b> usually 35 x 45 mm too, but many online forms ask for a digital photo within a size limit in KB. Always read the form's own instructions.</li>
<li><b>US visa:</b> 2 x 2 inches (51 x 51 mm), white background.</li>
</ul>
<p>Rules change, so check the official site of the authority before printing for a passport or visa.</p>
<h2>How many fit on one sheet</h2>
<p>On a 4 x 6 inch photo paper, 35 x 45 mm photos fit 8 to a sheet with small cutting gaps. On A4 you can fit many more, which suits students who need extra copies for forms.</p>
<h2>Checks before printing</h2>
<ul>
<li>Plain, light background with no shadows behind the head.</li>
<li>Face straight to the camera, both ears visible where required, eyes open, no glare on glasses.</li>
<li>Head in the middle of the frame with space above the hair.</li>
<li>Print at 100% scale. "Fit to page" in the print window will shrink or stretch the photo and the size will be wrong.</li>
</ul>
<h2>Making photo sheets faster</h2>
<p>The PrintQR shop dashboard has a passport photo sheet tool that places a photo in a grid at the right size, so you do not have to arrange copies by hand in an editor.</p>
'''),
  dict(slug='id-card-print-both-sides',
    title='How to print both sides of an ID card on one page',
    desc='Print the front and back of an Aadhaar, PAN, voter or other ID card on a single sheet at the right size, and keep the copy safe.',
    body='''
<p>Offices, banks and admission desks often ask for a copy of an ID card with the front and back on one page. Printing the two photos separately wastes paper and the cards often come out too big or too small.</p>
<h2>Getting good photos of the card</h2>
<ul>
<li>Place the card on a dark, plain surface so its edges are clear.</li>
<li>Hold the phone straight above it, not at an angle, in good light.</li>
<li>Avoid the flash, which leaves a white glare on laminated cards.</li>
</ul>
<h2>Putting both sides on one page</h2>
<p>A standard ID card is about 85.6 x 54 mm. Placed one above the other near the top of an A4 sheet, at real size, the copy looks like the card and stays readable. The PrintQR shop dashboard has an ID card tool that crops both sides and places them on one page at card size.</p>
<h2>Keep the copy safe</h2>
<p>An ID copy can be misused. Two habits help:</p>
<ul>
<li>Write the purpose and the date across the copy, for example "For bank account opening only, 1 Dec 2026", without covering the photo or number.</li>
<li>For Aadhaar, UIDAI offers a masked Aadhaar download that hides most of the number. Use it when the full number is not required.</li>
</ul>
<p>Shop owners should never keep customers' ID copies on the shop computer after printing. See <a href="/guides/customer-file-privacy">keeping customer files private</a>.</p>
'''),
  dict(slug='customer-file-privacy',
    title="Keeping customers' files private at a print shop",
    desc="Practical habits for cyber cafe and print shop owners to protect customers' documents: no WhatsApp on the shop PC, automatic deletion, pen drive safety.",
    body='''
<p>Customers hand a print shop some of their most private papers: ID cards, bank statements, mark sheets, medical reports. Most leaks are not hacking. They are files left in a Downloads folder, a WhatsApp chat on the shop computer, or a pen drive virus. A few habits close those gaps.</p>
<h2>Stop collecting files in chats</h2>
<p>When customers send files to the shop's WhatsApp, every document stays in that chat, on the phone and on any computer logged into WhatsApp Web. Taking files by QR code sends them to the shop's order screen instead, and nothing lands in a personal chat.</p>
<h2>Delete files after printing</h2>
<p>Old files are a risk and they slow the computer down. On PrintQR, uploaded files are deleted automatically: after 3 hours on the free plan, and the paid plans keep them longer for reprints. If you download a file to print it, delete it from the shop computer when the job is done.</p>
<h2>Be careful with pen drives</h2>
<ul>
<li>Keep antivirus on and updated, and scan pen drives before opening them.</li>
<li>Do not open .exe or shortcut files from a customer's drive.</li>
<li>Copy only the file to print, never the whole drive.</li>
</ul>
<h2>Lock the shop computer</h2>
<p>Use a password on the shop PC and lock it when you step away. Log out of email and chat accounts on shared computers.</p>
<h2>Tell customers</h2>
<p>A small note at the counter, "Files are deleted automatically after printing", builds trust. Customers notice a shop that takes their documents seriously, and they come back.</p>
'''),
  dict(slug='set-print-rates',
    title='How to set printing rates at your shop',
    desc='A practical way for print shop owners to work out per-page rates for black and white and colour printing, double side and bulk jobs.',
    body='''
<p>Many shops copy the rate of the shop next door. That is a starting point, but your costs may be different, and a rate that loses money on colour pages adds up fast. Here is a simple way to set rates that cover costs.</p>
<h2>Work out your cost per page</h2>
<ol>
<li><b>Paper:</b> divide the price of a ream by 500. That is your paper cost per sheet.</li>
<li><b>Ink or toner:</b> divide the cartridge or bottle price by the number of pages the maker says it prints. Colour costs more because it uses several inks.</li>
<li><b>Wear and power:</b> printers need servicing, drums and rollers. Add a small amount per page for this.</li>
</ol>
<p>Add these three for your real cost per page, separately for black and white and for colour.</p>
<h2>Add your margin</h2>
<p>Your rate has to pay for your time, rent and the jobs you reprint for free. A rate that is only slightly above cost leaves nothing when a page jams or a customer changes their mind.</p>
<h2>Double side and bulk</h2>
<ul>
<li>Double side saves paper but not ink. Many shops charge a little less than two single pages.</li>
<li>For big jobs, such as a 200-page thesis, a lower per-page rate wins the order and still pays well overall.</li>
</ul>
<h2>Show the price before you print</h2>
<p>Most counter arguments are about price after printing. When customers send files by QR on print.receipto.in, they see the total from your rates before sending, so the price is settled up front. Review your rates whenever paper or ink prices change.</p>
'''),
  dict(slug='scan-documents-with-phone',
    title='How to scan documents with your phone so they print clearly',
    desc='Take sharp, straight, readable phone scans of forms, certificates and notes that print cleanly at any print shop.',
    body='''
<p>Half the prints that come out grey, tilted or cut off started as a quick phone photo of a page. You do not need a scanner. You need light, a straight angle and the right app setting.</p>
<h2>Light comes first</h2>
<ul>
<li>Use daylight near a window, or a bright room light behind you, not above the page. A light directly above throws your phone's shadow on the paper.</li>
<li>Turn off the flash. It makes a bright spot in the middle and leaves the corners dark.</li>
</ul>
<h2>Hold the phone straight</h2>
<p>Put the page flat on a dark table so its edges stand out. Hold the phone parallel to the page, directly above the middle. A tilted phone makes the top of the page look narrower than the bottom, and the print looks crooked.</p>
<h2>Use a scan mode</h2>
<p>Google Drive on Android has a Scan button, the iPhone Notes and Files apps have Scan Documents, and many phone cameras have a document mode. These find the edges, straighten the page and whiten the background. Save the result as a PDF, which keeps several pages together in the right order.</p>
<h2>Check before you send</h2>
<ul>
<li>Zoom in on the smallest text. If you cannot read it on the phone, it will not be readable on paper.</li>
<li>Make sure no finger, table edge or shadow is inside the page.</li>
<li>For a signature or stamp, check it did not get washed out by the whitening filter.</li>
</ul>
<h2>Colour or black and white?</h2>
<p>For text documents, black and white is cheaper and often looks sharper. Use colour only when the colour matters, such as a stamped certificate or a photo. See <a href="/guides/black-and-white-or-colour">when to choose colour</a>.</p>
<p>When the scan is ready, send it to the shop by QR code and pick only the pages you need. See <a href="/guides/print-pdf-from-phone">printing a PDF from your phone</a>.</p>
'''),
  dict(slug='black-and-white-or-colour',
    title='Black and white or colour printing: which should you choose?',
    desc='When colour printing is worth paying for, when black and white is better, and how to avoid surprise costs on mixed documents.',
    body='''
<p>Colour pages usually cost several times more than black and white at a print shop. Choosing well for each job saves money without making your documents look worse.</p>
<h2>Choose black and white for</h2>
<ul>
<li>Notes, assignments, question papers and most forms.</li>
<li>Resumes, unless the design depends on colour. A clean black and white resume reads well.</li>
<li>Admit cards and hall tickets, unless the instructions ask for colour.</li>
<li>Long PDFs where only a few pages have small colour logos.</li>
</ul>
<h2>Choose colour for</h2>
<ul>
<li>Photos, passport photo sheets and anything with a face that must be recognised.</li>
<li>Certificates or documents where a coloured stamp or seal must be visible.</li>
<li>Charts and maps where colours carry meaning.</li>
<li>Posters, invitations and project covers.</li>
</ul>
<h2>Mixed documents</h2>
<p>A project report may need colour only on the cover and on a few chart pages. Send two orders: the colour pages in colour and the rest in black and white. On print.receipto.in you can pick the pages for each order from the same PDF, so you do not pay colour rates for plain text pages.</p>
<h2>How black and white previews help</h2>
<p>When you choose black and white, the preview shows your pages in grey. Check that coloured text, light highlights and charts are still readable. Yellow highlighter and light colours often disappear in black and white.</p>
<h2>For shop owners</h2>
<p>Put your black and white and colour rates on the screen customers see before they send. Customers who see the difference choose better, and there are fewer disputes at the counter. See <a href="/guides/set-print-rates">setting print rates</a>.</p>
'''),
  dict(slug='printer-problems-print-shop',
    title='Common printer problems at a print shop and quick fixes',
    desc='Paper jams, faded prints, lines on pages, wrong page size and slow printing: everyday fixes for cyber cafe and print shop owners.',
    body='''
<p>A printer that stops in the middle of a rush loses customers. Most everyday problems have quick fixes that do not need a technician. Always follow your printer maker's manual, and switch the printer off before reaching inside.</p>
<h2>Paper jams</h2>
<ul>
<li>Pull jammed paper out slowly in the direction it travels, so no small piece is left inside.</li>
<li>Fan the paper stack before loading, and do not overfill the tray.</li>
<li>Damp paper jams more. Keep reams sealed and away from the floor in the monsoon.</li>
</ul>
<h2>Faded or patchy prints</h2>
<ul>
<li>On a laser printer, take out the toner cartridge and rock it gently side to side to spread the toner.</li>
<li>On an ink tank printer, run the head cleaning from the printer's own menu or software, then print a nozzle check page.</li>
<li>Check the print quality setting is not on draft or toner save.</li>
</ul>
<h2>Lines or marks on every page</h2>
<p>A line in the same place on every page usually points to a dirty or scratched drum, or a dirty glass on the scanner side of a copier. Clean the scanner glass with a soft cloth. A scratched drum needs replacing.</p>
<h2>Wrong size or cut-off pages</h2>
<p>Many PDFs from phones are in Letter size, not A4. In the print window, choose A4 and "Fit to printable area" for documents, but use actual size (100%) for passport photos and ID cards, where the size must be exact.</p>
<h2>Slow printing during a rush</h2>
<ul>
<li>Print large PDFs in black and white mode when colour is not needed. Colour processing is slower.</li>
<li>Keep the shop computer free of old downloads and unused programs.</li>
<li>Take orders by QR code so the next customer's files are already waiting, instead of each customer opening WhatsApp at the counter.</li>
</ul>
'''),
]

CSS = '''*{box-sizing:border-box}body{margin:0;font:17px/1.65 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2420;background:#f7f5ef}
a{color:#3f6212}header{background:#0b1210;color:#fff}header .in,main,footer .in{max-width:760px;margin:0 auto;padding:0 20px}
header .in{display:flex;align-items:center;gap:10px;height:60px}header a{color:#a6e22e;text-decoration:none;font-weight:800}
header nav{margin-left:auto;display:flex;gap:16px}header nav a{color:#fff;font-weight:600;font-size:15px}
main{padding:28px 20px 48px}h1{font-size:32px;line-height:1.2;margin:8px 0 6px}h2{font-size:22px;margin:30px 0 8px}
.meta{color:#6b726d;font-size:14px;margin-bottom:20px}li{margin:4px 0}
.cards{list-style:none;padding:0;display:grid;gap:14px}.cards li a{display:block;background:#fff;border:1px solid #e4e0d4;border-radius:14px;padding:16px 18px;text-decoration:none;color:#1d2420}
.cards b{display:block;font-size:18px;color:#0b1210;margin-bottom:4px}.cta{margin-top:36px;background:#0b1210;color:#fff;border-radius:16px;padding:20px 22px}
.cta a{display:inline-block;margin-top:8px;background:#a6e22e;color:#0b1210;font-weight:800;padding:10px 16px;border-radius:10px;text-decoration:none}
footer{border-top:1px solid #e4e0d4;color:#6b726d;font-size:14px;padding:22px 0}footer a{margin-right:14px}'''

def page(title, desc, path, content):
    url = SITE + path
    e = html.escape
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{e(title)} – Print by Receipto</title>
<meta name="description" content="{e(desc)}" />
<link rel="canonical" href="{url}" />
<meta property="og:title" content="{e(title)}" />
<meta property="og:description" content="{e(desc)}" />
<meta property="og:url" content="{url}" />
<meta property="og:image" content="{SITE}/og.png" />
<link rel="icon" href="/favicon.ico" />
<link rel="stylesheet" href="/guides/guides.css" />
</head>
<body>
<header><div class="in"><a href="/">Print by Receipto</a><nav><a href="/guides/">Guides</a><a href="/login">Shop login</a></nav></div></header>
<main>
{content}
<div class="cta"><b>Run a print shop or cyber cafe?</b><br />Take files by QR code, show the price up front and give every customer a token. Free to start.<br /><a href="/login">Create your shop page</a></div>
</main>
<footer><div class="in"><a href="/guides/">All guides</a><a href="/legal/privacy">Privacy</a><a href="/legal/terms">Terms</a><a href="/legal/contact">Contact</a><br />© 2026 Receipto · print.receipto.in</div></footer>
</body>
</html>
'''

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'guides.css'), 'w') as f: f.write(CSS)
for g in GUIDES:
    others = [o for o in GUIDES if o['slug'] != g['slug']][:3]
    more = '<h2>More guides</h2><ul>' + ''.join(f'<li><a href="/guides/{o["slug"]}">{html.escape(o["title"])}</a></li>' for o in others) + '</ul>'
    content = f'<p class="meta"><a href="/guides/">Guides</a> · Updated {UPDATED}</p><h1>{html.escape(g["title"])}</h1>{g["body"]}{more}'
    with open(os.path.join(OUT, g['slug'] + '.html'), 'w') as f:
        f.write(page(g['title'], g['desc'], '/guides/' + g['slug'], content))
cards = ''.join(f'<li><a href="/guides/{g["slug"]}"><b>{html.escape(g["title"])}</b>{html.escape(g["desc"])}</a></li>' for g in GUIDES)
idx = f'<h1>Printing guides</h1><p class="meta">Practical help for print shop owners and their customers.</p><ul class="cards">{cards}</ul>'
with open(os.path.join(OUT, 'index.html'), 'w') as f:
    f.write(page('Printing guides for print shops and customers', 'Practical guides on QR printing, PDF pages, passport photos, ID card copies, print rates and keeping customer files private.', '/guides/', idx))
print('wrote', len(GUIDES), 'guides')
