// Adapt the existing engine-controlled actions rather than reimplementing chess rules.
export function installSimpleControls() {
    const $ = selector => document.querySelector(selector);
    const undo = $('.remote-btn.left'), redo = $('.remote-btn.right');
    const previous = $('.remote-btn.up'), next = $('.remote-btn.down');
    const submit = $('.remote-btn.ok'), hint = $('#hintBtn'), selection = $('#selectedDisplay');
    const simpleUndo = $('#simpleUndo'), simpleRedo = $('#simpleRedo'), simpleSubmit = $('#simpleSubmit'), simpleHint = $('#simpleHint');
    const suggestion = $('#chessSuggestion');
    let suggesting = false;
    const available = button => !button.disabled && !button.classList.contains('inactive');
    function sync() {
        simpleUndo.disabled = !available(undo) && !available(previous);
        simpleUndo.textContent = available(undo) || !available(previous) ? 'Undo' : 'Undo turn';
        simpleRedo.disabled = !available(redo) && !available(next);
        simpleRedo.textContent = available(redo) || !available(next) ? 'Redo' : suggesting ? 'Play suggestion' : 'Redo turn';
        simpleSubmit.disabled = !available(submit);
        simpleHint.disabled = hint.disabled;
        suggestion.hidden = !suggesting || !available(next);
        suggestion.textContent = suggestion.hidden ? '' : 'Suggested turn: ' + selection.textContent;
    }
    function resetSuggestion() { suggesting = false; sync(); }
    simpleUndo.onclick = () => { resetSuggestion(); (available(undo) ? undo : previous).click(); };
    simpleRedo.onclick = () => { (suggesting && available(next) ? next : available(redo) ? redo : next).click(); resetSuggestion(); };
    simpleSubmit.onclick = () => { resetSuggestion(); submit.click(); };
    simpleHint.onclick = () => { suggesting = true; hint.click(); sync(); };
    $('#canvas').addEventListener('pointerdown', resetSuggestion);
    $('#simpleFocus').onclick = () => $('#btnFocus').click();
    $('#simpleFlip').onclick = () => $('#btnFlip').click();
    $('#simpleSave').onclick = () => $('#btnExport').click();
    $('#simpleLoad').onclick = () => $('#btnImport').click();
    $('#simpleHelp').onclick = () => $('#simpleChessHelp').showModal();
    $('#simpleNew').onclick = () => { if (confirm('Start a new game? Unsaved progress will be lost.')) location.reload(); };
    const observer = new MutationObserver(sync);
    for (const button of [undo, redo, previous, next, submit, hint]) observer.observe(button, {attributes:true, attributeFilter:['disabled','class']});
    observer.observe(selection, {childList:true, characterData:true, subtree:true});
    sync();
}
