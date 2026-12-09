# Signing-document fixtures
`contract-src.html` is the source for the text PDF and page image.
`scan-src.html` wraps the page image into the scanned-PDF fixture.
`blank-src.html` and `blank-page.jpg` are the empty scan controls.
`contract-old.doc` is built by `node tools/make-signdoc-old-doc.mjs` from `word-text.txt`: a minimal Word 97 binary written without Microsoft Word, whose `SaveAs2` never returned on this machine.
