const en = {
  titlePlaceholder: "Title",
  headingPlaceholder: "Heading",
  textPlaceholder: "Write here, or add an image, list or table with the buttons above",
  toolbar: "Editing tools", style: "Text or heading", heading: (level: number) => `Heading ${level}`,
  add: "Add below",
  blockMenu: "Click for options, drag to move",
  text: "Text", h1: "Heading 1", h2: "Heading 2", h3: "Heading 3",
  bullets: "Bulleted list", numbers: "Numbered list", tasks: "Checklist",
  quote: "Quote", code: "Code block", table: "Table", image: "Image", divider: "Divider",
  turnInto: "Turn into", moveUp: "Move up", moveDown: "Move down", remove: "Delete",
  bold: "Bold", italic: "Italic", strike: "Strikethrough", inlineCode: "Code", link: "Link",
  linkPlaceholder: "Paste or type a web address", apply: "Apply", removeLink: "Remove link", openLink: "Open",
  alt: "Describe the image", replaceImage: "Replace", noImage: "Image not found",
  rowAdd: "Add row", colAdd: "Add column", rowRemove: "Delete row", colRemove: "Delete column",
  language: "Language",
  keptAsIs: "Kept exactly as written", editSource: "Edit source", done: "Done",
  blocked: "Not saved yet: this edit would change other parts of the document. Undo it or edit the source.",
  nothing: "No match"
};

const ko: typeof en = {
  titlePlaceholder: "제목",
  headingPlaceholder: "제목",
  textPlaceholder: "내용을 쓰거나 위 버튼으로 이미지, 목록, 표를 추가하세요",
  toolbar: "편집 도구", style: "본문·제목 선택",
  heading: (level: number) => ["큰 제목", "중간 제목", "작은 제목"][level - 1] ?? `제목 ${level}`,
  add: "아래에 추가",
  blockMenu: "누르면 메뉴, 끌면 이동",
  text: "본문", h1: "큰 제목", h2: "중간 제목", h3: "작은 제목",
  bullets: "글머리 목록", numbers: "번호 목록", tasks: "체크리스트",
  quote: "인용", code: "코드 블록", table: "표", image: "이미지", divider: "구분선",
  turnInto: "바꾸기", moveUp: "위로 이동", moveDown: "아래로 이동", remove: "삭제",
  bold: "굵게", italic: "기울임", strike: "취소선", inlineCode: "코드", link: "링크",
  linkPlaceholder: "웹 주소를 붙여 넣으세요", apply: "적용", removeLink: "링크 해제", openLink: "열기",
  alt: "이미지 설명", replaceImage: "바꾸기", noImage: "이미지를 찾을 수 없습니다",
  rowAdd: "행 추가", colAdd: "열 추가", rowRemove: "행 삭제", colRemove: "열 삭제",
  language: "언어",
  keptAsIs: "원문 그대로 보관", editSource: "원문 편집", done: "완료",
  blocked: "아직 저장되지 않았습니다. 이 편집은 문서의 다른 부분까지 바꿉니다. 실행 취소하거나 원문을 고쳐 주세요.",
  nothing: "일치하는 항목 없음"
};

export const t = document.documentElement.lang.startsWith("ko") ? ko : en;
