function setupPanelNotifications({ role, api, isActive, buttonClass, onCounts }) {
  const inbox = document.querySelector("#panelNotificationList");
  const status = document.querySelector("#panelNotificationStatus");
  const readAll = document.querySelector("#panelNotificationReadAll");
  const endpoint = `/api/${role}/notifications`;
  let pending = null;
  let renderedNotes = "";

  function render(data) {
    onCounts?.(data);
    readAll.hidden = data.unread === 0;
    const caption = data.total > data.notifications.length
      ? `Showing the latest ${data.notifications.length} of ${data.total} notifications.`
      : "";
    status.textContent = data.total ? caption : "No notifications yet.";

    const incomingNotes = JSON.stringify(data.notifications);
    if (incomingNotes === renderedNotes) return;
    renderedNotes = incomingNotes;

    const cards = data.notifications.map((note) => {
      const card = document.createElement("article");
      card.className = "panel-notification";
      if (!note.read) card.classList.add("is-unread");

      const title = document.createElement("strong");
      title.textContent = note.title;
      const text = document.createElement("p");
      text.textContent = note.text;
      const time = document.createElement("time");
      time.dateTime = note.created_at;
      time.textContent = new Date(note.created_at).toLocaleString("en-IN");
      card.append(title, text, time);

      if (!note.read) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = buttonClass;
        button.textContent = "Mark as read";
        button.addEventListener("click", () => refresh(`/${note.id}/read`, button));
        card.append(button);
      }
      return card;
    });
    inbox.replaceChildren(...cards);
  }

  function refresh(action, button) {
    if (pending && !action) return pending;
    if (button) button.disabled = true;

    const task = Promise.resolve(pending).then(async () => {
      try {
        if (action) await api("PATCH", endpoint + action);
        render(await api("GET", endpoint));
      } catch (error) {
        status.textContent = error.message || "Unable to load notifications.";
      } finally {
        if (button) button.disabled = false;
        if (pending === task) pending = null;
      }
    });
    pending = task;
    return task;
  }

  readAll.addEventListener("click", () => refresh("/read-all", readAll));
  setInterval(() => {
    if (!document.hidden && isActive()) refresh();
  }, 8000);

  return { load: () => refresh() };
}
