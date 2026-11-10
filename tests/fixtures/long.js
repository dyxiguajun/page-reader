for (let index = 1; index <= 500; index++) {
  const paragraph = document.createElement('p');
  paragraph.textContent = `Requirement ${index}: TASK-${100 + index} — estimate 4. This anonymous test paragraph should survive extraction and chunking without losing content. 最后一行也需要保留。`;
  document.getElementById('content').append(paragraph);
}
