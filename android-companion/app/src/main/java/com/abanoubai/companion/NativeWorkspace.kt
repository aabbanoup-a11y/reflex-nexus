package com.abanoubai.companion

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val Gold = Color(0xFFD6A84C)
private val Panel = Color(0xFF17171C)
private val Ink = Color(0xFFF5F1E8)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NativeWorkspaceScreen() {
    val context = androidx.compose.ui.platform.LocalContext.current
    val auth = remember { NativeAuthClient(context.applicationContext) }
    var signedIn by remember { mutableStateOf(auth.isSignedIn()) }
    var startupError by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf("المحادثة") }
    LaunchedEffect(Unit) {
        if (!signedIn) {
            runCatching { auth.ensureAnonymousSession() }
                .onSuccess { signedIn = true }
                .onFailure { startupError = it.message ?: "تعذر بدء جلسة الاستخدام." }
        }
    }
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()

    if (!signedIn) {
        Column(Modifier.fillMaxSize().background(Color(0xFF0D0D10)).padding(24.dp), verticalArrangement = Arrangement.Center) {
            Text("A / ABANOUBAI", color = Gold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(16.dp))
            if (startupError.isBlank()) CircularProgressIndicator(color = Gold)
            Text(if (startupError.isBlank()) "جارٍ تجهيز مساحة الاستخدام…" else startupError, color = Ink, fontSize = 14.sp)
            if (startupError.isNotBlank()) {
                Spacer(Modifier.height(12.dp))
                OutlinedButton(onClick = { startupError = ""; scope.launch { runCatching { auth.ensureAnonymousSession() }.onSuccess { signedIn = true }.onFailure { startupError = it.message ?: "تعذر بدء الجلسة." } } }) { Text("إعادة المحاولة") }
            }
        }
        return
    }

    ModalNavigationDrawer(
        drawerState = drawer,
        drawerContent = {
            ModalDrawerSheet(
                drawerContainerColor = Panel,
                drawerContentColor = Ink,
                modifier = Modifier.width(290.dp)
            ) {
                Column(Modifier.fillMaxSize().padding(18.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.size(46.dp).background(Color(0xFF0D0D10), RoundedCornerShape(14.dp)),
                            contentAlignment = Alignment.Center
                        ) { Text("A", color = Gold, fontSize = 27.sp, fontWeight = FontWeight.Bold) }
                        Spacer(Modifier.width(12.dp))
                        Column {
                            Text("AbanoubAI", fontSize = 19.sp, fontWeight = FontWeight.Bold)
                            Text("PERSONAL INTELLIGENCE OS", color = Gold, fontSize = 9.sp)
                        }
                    }
                    Spacer(Modifier.height(24.dp))
                    listOf("المحادثة", "أوامر الهاتف", "الإعدادات").forEach { item ->
                        NavigationDrawerItem(
                            label = { Text(item) },
                            selected = selected == item,
                            onClick = {
                                selected = item
                                scope.launch { drawer.close() }
                            },
                            modifier = Modifier.padding(vertical = 4.dp),
                            shape = RoundedCornerShape(12.dp)
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    Text("استخدام مباشر — دون حساب", color = Ink.copy(alpha = .65f), fontSize = 11.sp)
                }
            }
        }
    ) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text("AbanoubAI", fontWeight = FontWeight.Bold)
                            Text(selected, color = Gold, fontSize = 11.sp)
                        }
                    },
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawer.open() } }) {
                            Text("☰", color = Ink, fontSize = 22.sp)
                        }
                    }
                )
            },
            containerColor = Color(0xFF0D0D10)
        ) { padding ->
            Box(Modifier.fillMaxSize().padding(padding)) {
                when (selected) {
                    "المحادثة" -> NativeChatScreen(auth)
                    "أوامر الهاتف" -> NativePhoneCommands(context)
                    else -> NativeSettingsScreen(auth) { signedIn = false }
                }
            }
        }
    }
}

@Composable
private fun NativeLoginScreen(auth: NativeAuthClient, onSignedIn: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()

    Column(
        Modifier.fillMaxSize().background(Color(0xFF0D0D10)).padding(24.dp),
        verticalArrangement = Arrangement.Center
    ) {
        Text("A  /  ABANOUBAI", color = Gold, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(14.dp))
        Text("مساحة الذكاء الخاصة بك", color = Ink, fontSize = 27.sp, fontWeight = FontWeight.Bold)
        Text("تسجيل دخول مباشر وآمن — دون فتح الموقع داخل التطبيق.", color = Ink.copy(alpha = .65f), fontSize = 13.sp)
        Spacer(Modifier.height(26.dp))
        OutlinedTextField(
            value = email,
            onValueChange = { email = it; error = "" },
            label = { Text("البريد الإلكتروني") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = password,
            onValueChange = { password = it; error = "" },
            label = { Text("كلمة المرور") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth()
        )
        if (error.isNotBlank()) {
            Spacer(Modifier.height(12.dp))
            Text(error, color = Color(0xFFFF9B91), fontSize = 12.sp)
        }
        Spacer(Modifier.height(18.dp))
        Button(
            onClick = {
                scope.launch {
                    busy = true
                    error = ""
                    runCatching { auth.signIn(email, password) }
                        .onSuccess { onSignedIn() }
                        .onFailure { error = it.message ?: "تعذر تسجيل الدخول." }
                    busy = false
                }
            },
            enabled = !busy && email.isNotBlank() && password.isNotBlank(),
            modifier = Modifier.fillMaxWidth()
        ) {
            if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            else Text("تسجيل الدخول")
        }
        Spacer(Modifier.height(12.dp))
        Text(
            "تُحفظ جلسة الدخول مشفّرة باستخدام Android Keystore. لا تضع كلمة المرور أو مفاتيح الخدمات داخل المحادثة.",
            color = Ink.copy(alpha = .5f), fontSize = 11.sp
        )
    }
}

@Composable
private fun NativeChatScreen(auth: NativeAuthClient) {
    val messages = remember {
        mutableStateListOf(
            NativeChatMessage("assistant", "مرحبًا. هذه محادثة AbanoubAI الأصلية داخل Android. عند الاتصال أستخدم نماذجك السحابية مباشرة، دون بوابة Lovable.")
        )
    }
    var input by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) listState.animateScrollToItem(messages.lastIndex)
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(color = Panel, shape = RoundedCornerShape(30.dp)) {
                Text("● جلسة ضيف آمنة", color = Color(0xFF9ED9A5), fontSize = 11.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp))
            }
            Spacer(Modifier.weight(1f))
            Text("Cloud AI · Team routing", color = Gold, fontSize = 10.sp)
        }
        Spacer(Modifier.height(10.dp))
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            state = listState,
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            items(messages) { message ->
                val mine = message.role == "user"
                Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.Start else Arrangement.End) {
                    Surface(
                        color = if (mine) Color(0xFF242329) else Panel,
                        shape = RoundedCornerShape(18.dp),
                        modifier = Modifier.fillMaxWidth(.92f)
                    ) {
                        Column(Modifier.padding(14.dp)) {
                            Text(if (mine) "أنت" else "AbanoubAI", color = Gold, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.height(5.dp))
                            Text(message.content, color = Ink, fontSize = 14.sp, lineHeight = 21.sp)
                        }
                    }
                }
            }
            if (busy) {
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("النماذج السحابية تعمل على طلبك…", color = Ink.copy(alpha = .6f), fontSize = 12.sp)
                    }
                }
            }
        }
        if (error.isNotBlank()) {
            Text(error, color = Color(0xFFFF9B91), fontSize = 11.sp, modifier = Modifier.padding(vertical = 6.dp))
        }
        Row(verticalAlignment = Alignment.Bottom) {
            TextField(
                value = input,
                onValueChange = { input = it; error = "" },
                placeholder = { Text("اكتب رسالتك…") },
                modifier = Modifier.weight(1f),
                maxLines = 5,
                shape = RoundedCornerShape(18.dp)
            )
            Spacer(Modifier.width(8.dp))
            Button(
                onClick = {
                    val prompt = input.trim()
                    if (prompt.isNotEmpty() && !busy) {
                        input = ""
                        messages.add(NativeChatMessage("user", prompt))
                        busy = true
                        error = ""
                        scope.launch {
                            runCatching { auth.sendMessage(prompt, messages.dropLast(1).toList()) }
                                .onSuccess { messages.add(NativeChatMessage("assistant", it)) }
                                .onFailure { error = it.message ?: "تعذر الحصول على رد." }
                            busy = false
                        }
                    }
                },
                enabled = input.isNotBlank() && !busy,
                modifier = Modifier.height(54.dp)
            ) { Text("إرسال") }
        }
    }
}

@Composable
private fun NativePhoneCommands(context: Context) {
    var command by remember { mutableStateOf("") }
    var output by remember { mutableStateOf("الأوامر المحلية المتاحة تعمل من داخل الهاتف فقط. الأوامر الحساسة أو التي تؤثر على بياناتك تحتاج مراجعة وموافقة.") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().padding(18.dp)) {
        Text("أوامر الهاتف", color = Ink, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Text("تنفيذ محلي لأوامر واضحة يطلبها المستخدم.", color = Ink.copy(alpha = .6f), fontSize = 12.sp)
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(
            value = command,
            onValueChange = { command = it },
            label = { Text("اكتب أمرًا محليًا") },
            modifier = Modifier.fillMaxWidth(),
            minLines = 2,
            maxLines = 4
        )
        Spacer(Modifier.height(10.dp))
        Button(
            onClick = {
                val request = command.trim()
                if (request.isNotBlank()) {
                    busy = true
                    scope.launch {
                        output = withContext(Dispatchers.IO) {
                            runCatching { LocalAgentController.handle(context, request) }
                                .getOrElse { "لم يتم تنفيذ الأمر: ${it.message ?: "خطأ غير معروف"}" }
                        }
                        busy = false
                    }
                }
            },
            enabled = command.isNotBlank() && !busy
        ) {
            if (busy) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
            else Text("تنفيذ الأمر")
        }
        Spacer(Modifier.height(18.dp))
        Surface(color = Panel, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
            Text(output, color = Ink, modifier = Modifier.padding(16.dp), fontSize = 13.sp, lineHeight = 20.sp)
        }
    }
}

@Composable
private fun NativeSettingsScreen(auth: NativeAuthClient, onSignedOut: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(20.dp)) {
        Text("الإعدادات", color = Ink, fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(10.dp))
        Text("وضع الاستخدام: ضيف تلقائيًا — بلا بريد أو كلمة مرور أو حساب مالك.", color = Ink.copy(alpha = .65f), fontSize = 13.sp)
        Spacer(Modifier.height(16.dp))
        Text(
            "نسخة Android مستقلة: لا تستخدم WebView ولا تفتح الموقع. تُنشأ جلسة ضيف مؤقتة ومشفّرة في الخلفية لعزل المحادثات، ثم يوجّه الخادم الطلب إلى التخصصات المناسبة من فريق الموظفين. لا توجد نماذج محلية على الهاتف.",
            color = Ink.copy(alpha = .55f), fontSize = 12.sp, lineHeight = 19.sp
        )
    }
}
