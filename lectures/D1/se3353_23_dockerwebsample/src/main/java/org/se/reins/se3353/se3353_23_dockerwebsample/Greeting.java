package org.se.reins.se3353.se3353_23_dockerwebsample;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class Greeting {
    @GetMapping("/greeting")
    public String greeting(){
        return "Hello World!";
    }
}
