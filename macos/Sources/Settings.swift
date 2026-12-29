import SwiftUI
import ServiceManagement
import UniformTypeIdentifiers
private typealias LocalState<Value> = SwiftUI.State<Value>

private struct ItemPrompt: View {
    @ObservedObject var editor: Editor
    let prompt: Prompt
    @LocalState private var name = ""
    @FocusState private var focused: Bool
    var body: some View {
        VStack(alignment:.leading,spacing:16) {
            Text(prompt.title).font(.title3.bold()).fixedSize(horizontal:false,vertical:true)
            if prompt.action == .remove {
                Text(prompt.item?.folder == true ? L.removeFolder : L.removeApp)
                    .foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
            } else {
                TextField(L.name,text:$name).textFieldStyle(.roundedBorder).focused($focused)
            }
            HStack {
                Spacer()
                Button(L.cancel) { editor.prompt = nil }.keyboardShortcut(.cancelAction)
                Button(prompt.action == .remove ? L.remove : L.done) {
                    editor.confirm(prompt,name:name)
                }.keyboardShortcut(.defaultAction)
                 .disabled(prompt.action != .remove && (name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || name.count > 64))
            }
        }.padding(24).frame(width:380)
         .onAppear { name = prompt.item?.displayName ?? ""; focused = true }
    }
}

private struct ToolButton: View {
    var symbol: String
    var label: String
    var disabled = false
    var action: () -> Void
    @LocalState private var hover = false
    var body: some View {
        Button(action:action) {
            Image(systemName:symbol).font(.system(size:12,weight:.medium)).frame(width:26,height:26)
                .foregroundStyle(hover && symbol == "trash" ? Color(rgb:0xFFA6A9) : Color(rgb:0xCDD4DE))
                .background(.white.opacity(hover ? 0.09:0),in:RoundedRectangle(cornerRadius:7))
                .contentShape(Rectangle())
        }.buttonStyle(.plain).opacity(disabled ? 0.28:1).disabled(disabled)
         .onHover { hover = $0 }.help(label).accessibilityLabel(label)
    }
}

private struct EntryRow: View {
    @ObservedObject var editor: Editor
    let entry: Entry
    let position: Int
    let active: Bool
    var body: some View {
        HStack(spacing:9) {
            Text(String(format:"%02d",position+1)).font(.system(size:11,design:.monospaced))
                .foregroundStyle(active ? Color.frost:Color(rgb:0x9097A4)).frame(width:20)
            Button {
                if entry.folder { editor.trail.append(entry.id) }
                else { editor.prompt = Prompt(action:.rename,item:entry) }
            } label: {
                HStack(spacing:10) {
                    ItemIcon(entry:entry,size:34)
                    Text(entry.displayName).font(.system(size:14,weight:.medium)).lineLimit(1)
                    if entry.folder {
                        Text("\(entry.children.count)").font(.caption.monospacedDigit()).foregroundStyle(Color.silver)
                        Image(systemName:"chevron.right").font(.caption2.bold()).foregroundStyle(Color.silver)
                    }
                    Spacer(minLength:0)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).help(entry.path ?? L.openFolder)
            HStack(spacing:1) {
                ToolButton(symbol:"arrow.up",label:L.up,disabled:position == 0) { editor.move(entry.id,by:-1) }
                ToolButton(symbol:"arrow.down",label:L.down,disabled:position+1 == editor.items.count) { editor.move(entry.id,by:1) }
                ToolButton(symbol:"pencil",label:L.rename) { editor.prompt = Prompt(action:.rename,item:entry) }
                ToolButton(symbol:"trash",label:L.removeFromWheel) { editor.prompt = Prompt(action:.remove,item:entry) }
            }
        }.padding(.horizontal,10).frame(height:47)
         .background(active ? Color.frost.opacity(0.11) : Color.white.opacity(0.025),in:RoundedRectangle(cornerRadius:10))
         .contentShape(Rectangle())
    }
}

struct Settings: View {
    @ObservedObject var editor: Editor
    @LocalState private var hoverID: UUID?
    @LocalState private var dropTarget = false
    @LocalState private var previewIndex: Int?
    private var highlighted: Int? { previewIndex ?? editor.items.firstIndex { $0.id == hoverID } }
    private var full: Bool { editor.items.count >= Configuration.capacity }

    private var wheel: some View {
        Wheel(items:editor.items,folder:editor.folder,selected:highlighted)
            .id(editor.language)
            .contentShape(Circle())
            .onContinuousHover { phase in
                switch phase {
                case .active(let p):
                    let x = p.x-164, y = 164-p.y
                    previewIndex = (61...150).contains(hypot(x,y)) ? WheelLayout.sector(x:x,y:y,count:editor.items.count) : nil
                case .ended: previewIndex = nil
                }
            }
            .onTapGesture { point in
                let layout = WheelLayout(point:CGPoint(x:164,y:164),visible:CGRect(x:0,y:0,width:328,height:328))
                switch layout.click(CGPoint(x:point.x,y:328-point.y),items:editor.items) {
                case .folder(let index): editor.trail.append(editor.items[index].id)
                case .settings: editor.trail.removeAll()
                case .program, .none: break
                }
            }
    }

    private var left: some View {
        VStack(alignment:.leading,spacing:0) {
            HStack(spacing:10) {
                Image(nsImage:Art.mark).resizable().frame(width:32,height:32)
                Text("Tosen").font(.system(size:24,weight:.semibold)).tracking(-0.5)
                Spacer()
                Button { editor.openWheel() } label: {
                    Label(L.openWheel,systemImage:"cursorarrow.click.2")
                        .font(.system(size:12,weight:.medium)).foregroundStyle(Color.frost)
                        .padding(.horizontal,11).frame(height:28)
                        .background(Color.frost.opacity(0.09),in:Capsule())
                }.buttonStyle(.plain).help(L.wheelHelp)
                 .disabled(editor.recording)
            }.padding(.horizontal,24).padding(.top,20)
            Spacer(minLength:4)
            wheel.frame(maxWidth:.infinity)
            Spacer(minLength:4)
            VStack(alignment:.leading,spacing:10) {
                HStack {
                    Text(L.shortcut).font(.system(size:13,weight:.medium))
                    Spacer()
                    Button { editor.record() } label: {
                        HStack(spacing:5) {
                            if editor.recording { Text(L.record).foregroundStyle(Color.frost) }
                            else {
                                ForEach(editor.draft.shortcut.symbols,id:\.self) { key in
                                    Text(key).font(.system(size:13,weight:.medium)).fixedSize()
                                        .frame(minWidth:16).padding(.horizontal,5).frame(height:25)
                                        .background(Color(rgb:0x303239),in:RoundedRectangle(cornerRadius:6))
                                        .overlay(RoundedRectangle(cornerRadius:6).strokeBorder(.white.opacity(0.14)))
                                }
                                Image(systemName:"pencil").font(.caption).foregroundStyle(Color.silver).padding(.leading,3)
                            }
                        }.contentShape(Rectangle())
                    }.buttonStyle(.plain).help(L.changeShortcut).accessibilityLabel("\(L.shortcut) \(editor.draft.shortcut.title)")
                }.frame(height:28)
                Text(editor.recording ? L.recordHelp :
                    L.gestureHelp)
                    .font(.system(size:12)).lineSpacing(2).foregroundStyle(Color.silver)
                    .fixedSize(horizontal:false,vertical:true).frame(minHeight:36,alignment:.topLeading)
                Divider().padding(.vertical,2)
                HStack {
                    Text(L.login).font(.system(size:13,weight:.medium))
                    Spacer()
                    if editor.needsApproval {
                        Button(L.allow) { SMAppService.openSystemSettingsLoginItems() }.buttonStyle(.link)
                    }
                    Toggle(L.login,isOn:$editor.login).labelsHidden().toggleStyle(.switch).controlSize(.small)
                }
                HStack(spacing:12) {
                    Label(L.languageLabel,systemImage:"globe")
                        .font(.system(size:13,weight:.medium))
                    Spacer(minLength:4)
                    Picker(L.languageLabel,selection:Binding(get:{ editor.language },set:editor.setLanguage)) {
                        ForEach(Language.allCases,id:\.self) { lang in
                            Text(verbatim:lang.title).tag(lang)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .accessibilityLabel(L.languageLabel)
                    .frame(width:190)
                }.frame(height:28)
            }.padding(.horizontal,24).padding(.bottom,20)
        }.frame(width:368).frame(maxHeight:.infinity)
         .background(RadialGradient(colors:[Color(rgb:0x30343D),Color(rgb:0x191A1F)],center:UnitPoint(x:0.5,y:0.39), startRadius:60,endRadius:235))
    }

    private var toolbar: some View {
        HStack(spacing:10) {
            if !editor.trail.isEmpty {
                ToolButton(symbol:"chevron.left",label:L.back) { editor.trail.removeLast() }
            }
            Text(editor.folder ?? L.wheel).font(.system(size:21,weight:.semibold))
                .lineLimit(1).truncationMode(.middle)
            Spacer()
            Text("\(editor.items.count) / 8").font(.system(size:12,weight:.semibold,design:.monospaced))
                .foregroundStyle(Color.frost).padding(.horizontal,10).padding(.vertical,5)
                .background(Color.frost.opacity(0.09),in:Capsule())
        }.frame(height:32)
    }
    private var stack: some View {
        ScrollView {
            VStack(spacing:4) {
                ForEach(Array(editor.items.enumerated()),id:\.element.id) { i,item in
                    EntryRow(editor:editor,entry:item,position:i,active:highlighted == i)
                        .onHover { inside in
                            if inside { hoverID = item.id }
                            else if hoverID == item.id { hoverID = nil }
                        }
                }
                if !full {
                    VStack(spacing:7) {
                        Image(systemName:"square.and.arrow.down").font(.system(size:18))
                        Text(L.drag).font(.system(size:12))
                    }.foregroundStyle(Color.silver).frame(maxWidth:.infinity).frame(height:78)
                     .overlay(RoundedRectangle(cornerRadius:11).strokeBorder(.white.opacity(0.17), style:StrokeStyle(lineWidth:1,dash:[5,4])))
                     .padding(.top,6)
                }
            }.padding(.vertical,2)
        }.overlay {
            if dropTarget {
                RoundedRectangle(cornerRadius:12).fill(Color(rgb:0x282F39).opacity(0.96))
                    .overlay(RoundedRectangle(cornerRadius:12).strokeBorder(Color.frost,lineWidth:2))
                    .overlay(Text(L.drop).font(.headline))
                    .allowsHitTesting(false)
            }
        }
        .onDrop(of:[UTType.fileURL],isTargeted:$dropTarget,perform:editor.drop)
    }

    private var right: some View {
        VStack(alignment:.leading,spacing:12) {
            toolbar
            HStack(spacing:10) {
                Button { editor.browse() } label: { Label(L.addApp,systemImage:"plus") }
                    .disabled(full)
                Button { editor.prompt = Prompt(action:.create) } label: { Label(L.newFolder,systemImage:"folder.badge.plus") }
                    .disabled(full || editor.trail.count >= Configuration.maxLevels - 1)
            }.controlSize(.large)
            stack
            if !editor.notice.isEmpty {
                Text(editor.notice).font(.system(size:12)).foregroundStyle(Color(rgb:0xFFB6A6))
                    .fixedSize(horizontal:false,vertical:true).textSelection(.enabled)
            }
            Divider()
            HStack(spacing:12) {
                if editor.changed {
                    Button(L.cancel) { editor.discard() }.buttonStyle(.plain).foregroundStyle(Color.silver)
                } else if editor.hasHotkey {
                    Label(L.saved,systemImage:"checkmark").font(.system(size:12)).foregroundStyle(Color.silver)
                }
                Spacer()
                Button(L.saveChanges) { editor.save() }
                    .buttonStyle(.plain).font(.system(size:13,weight:.medium))
                    .foregroundStyle(editor.changed || !editor.hasHotkey ? Color(rgb:0x15202D) : Color.silver)
                    .padding(.horizontal,17).frame(height:32)
                    .background(editor.changed || !editor.hasHotkey ? Color.frost : .white.opacity(0.06),in:Capsule())
                    .contentShape(Capsule())
                    .keyboardShortcut("s",modifiers:.command)
                    .disabled((!editor.changed && editor.hasHotkey) || editor.recording)
            }
        }.padding(22).background(Color(rgb:0x202126))
    }
    var body: some View {
        HStack(spacing:0) {
            left
            Divider()
            right
        }.frame(minWidth:820,minHeight:598)
         .environment(\.locale,Locale(identifier:editor.language.rawValue))
         .background(Color(rgb:0x202126)).preferredColorScheme(.dark)
         .sheet(item:$editor.prompt) { prompt in ItemPrompt(editor:editor,prompt:prompt) }
         .onChange(of:editor.trail) { _ in hoverID = nil; previewIndex = nil }
    }
}
